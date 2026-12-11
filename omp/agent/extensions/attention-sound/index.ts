// Plays a sound when an interactive omp session stops and needs you: the main
// agent ends its turn (with an answer or an error), shows an `ask` form, opens a
// plan for approval, or waits on a tool approval; also when a loop (`/loop`)
// finishes. A turn you stopped yourself (Esc) stays silent, and so do subagents
// and headless runs (`omp -p`, RPC, scripts), which get no turn or tool handlers:
// `ctx.sessionModes` exists only in the interactive TUI main session. At most
// one sound per session per 10 s.
//
// Which sound: OMP_ATTENTION_SOUND=0 mutes it; OMP_ATTENTION_SOUND=<file> plays
// that file (any format afplay plays, e.g. /System/Library/Sounds/Glass.aiff).
// Otherwise the attention.* file added last to ~/.omp/agent/sounds plays, so a
// clip dropped there wins. With none, "wubba lubba dub dub" plays, rendered once
// with macOS `say` into default-voice.m4a there. vstack's sync never reads that folder.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const SOUNDS = path.join(os.homedir(), ".omp", "agent", "sounds");
const LINE = "wubba lubba dub dub";
const VOICE = "Grandpa (English (US))";
const DEFAULT_CLIP = "default-voice.m4a";
const GAP_MS = 10_000;
// A finished turn waits this long before playing, so a turn that goes straight
// on (plan-goal starting the goal, goal mode, a queued message) stays silent.
const SETTLE_MS = 1_500;
// An `ask` form plays once it is on screen and still open after this long, so
// a batch aborted around it stays silent.
const ASK_SHOWN_MS = 100;

export interface AttentionDeps {
	env: Record<string, string | undefined>;
	now: () => number;
	play: () => Promise<void>;
}

export function attentionSound(pi: ExtensionAPI, deps: AttentionDeps): void {
	if (deps.env.OMP_ATTENTION_SOUND === "0") return;
	let watching = false;
	pi.on("session_start", (_event, ctx) => {
		// Tool lifecycle handlers also turn off omp's speculative task launch, so
		// subagents and headless runs must not carry them.
		if (watching || !ctx.hasUI || !ctx.sessionModes) return;
		watching = true;
		watch(pi, deps);
	});
}

function watch(pi: ExtensionAPI, deps: AttentionDeps): void {
	let lastPlayed = -Infinity;
	let muted = false;
	let generation = 0;
	// This run's latest reply, and the one the previous loop end saw. Taken from
	// message_end: a failed reply can be pruned from agent_end's context.
	let runReply: { stopReason?: string } | undefined;
	let settledReply: typeof runReply;
	// Loops started and not yet ended: omp can report a loop's end after the next
	// loop has started, and that late end must not mark the new reply as seen.
	let openLoops = 0;
	// Tool calls executing now, and each open `ask` with the calls it waits for:
	// `ask` shows its form only after every earlier call of its batch has ended.
	let running = new Set<string>();
	let asks = new Map<string, Set<string>>();

	const ding = (ctx: ExtensionContext) => {
		if (muted) return;
		const now = deps.now();
		if (now - lastPlayed < GAP_MS) return;
		lastPlayed = now;
		// Never awaited: the sound must not hold up omp.
		deps.play().catch((error: unknown) => {
			muted = true;
			const reason = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`attention-sound: could not play (${reason}); muted for this session`, "warning");
		});
	};
	const askShown = (id: string, ctx: ExtensionContext) => {
		ctx.setTimeout(() => {
			if (asks.has(id)) ding(ctx);
		}, ASK_SHOWN_MS);
	};

	pi.on("agent_start", () => {
		generation++;
		openLoops++;
		running = new Set();
		asks = new Map();
		runReply = undefined;
	});
	pi.on("message_end", event => {
		if (event.message.role === "assistant") runReply = event.message;
	});
	pi.on("agent_end", (event, ctx) => {
		const late = openLoops > 1;
		openLoops = Math.max(0, openLoops - 1);
		if (late) return;
		// No reply means the loop ended without one (a deadline, a cost cap); a reply
		// the previous pause already saw means Esc ended a wait on background work.
		const reply = runReply;
		const seen = reply === settledReply;
		settledReply = reply;
		if (event.willContinue || !reply || seen || reply.stopReason === "aborted") return;
		const ended = ++generation;
		ctx.setTimeout(() => {
			if (generation !== ended || !ctx.isIdle() || ctx.hasPendingMessages()) return;
			if (ctx.sessionModes?.getState().loop.status === "active") return; // the loop goes on by itself
			ding(ctx);
		}, SETTLE_MS);
	});
	pi.on("tool_execution_start", (event, ctx) => {
		const earlier = new Set(running);
		running.add(event.toolCallId);
		if (event.toolName !== "ask") return;
		asks.set(event.toolCallId, earlier);
		if (earlier.size === 0) askShown(event.toolCallId, ctx);
	});
	pi.on("tool_execution_end", (event, ctx) => {
		running.delete(event.toolCallId);
		asks.delete(event.toolCallId);
		for (const [id, earlier] of asks) {
			if (earlier.delete(event.toolCallId) && earlier.size === 0) askShown(id, ctx);
		}
	});
	pi.on("plan_review_requested", (_event, ctx) => ding(ctx));
	pi.on("tool_approval_requested", (_event, ctx) => ding(ctx));
	pi.on("mode_changed", (event, ctx) => {
		if (event.previous.loop.status === "active" && event.state.loop.status === "inactive" && ctx.isIdle()) ding(ctx);
	});
}

/**
 * The `attention.*` file in `dir` that arrived last, or undefined when there is none.
 * Arrival is ctime: copying or moving a clip in sets it, while Finder and unzip keep
 * a file's old modification time.
 */
export function newestClip(dir: string): string | undefined {
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	let newest: string | undefined;
	let newestCtime = -Infinity;
	for (const name of names) {
		if (!name.startsWith("attention.")) continue;
		const file = path.join(dir, name);
		const stat = fs.statSync(file);
		if (stat.isFile() && stat.ctimeMs > newestCtime) {
			newest = file;
			newestCtime = stat.ctimeMs;
		}
	}
	return newest;
}

/** The clip to play, or undefined when the default voice still has to be rendered. */
export function chooseClip(env: Record<string, string | undefined>, dir: string): string | undefined {
	const custom = env.OMP_ATTENTION_SOUND?.replace(/^~(?=\/|$)/, os.homedir());
	if (custom) {
		if (!fs.statSync(custom, { throwIfNoEntry: false })?.isFile()) {
			throw new Error(`OMP_ATTENTION_SOUND: no file at ${custom}`);
		}
		return custom;
	}
	const fallback = path.join(dir, DEFAULT_CLIP);
	return newestClip(dir) ?? (fs.existsSync(fallback) ? fallback : undefined);
}

async function run(argv: string[]): Promise<void> {
	const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
	proc.unref();
	const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
	if (code !== 0) throw new Error(`${argv[0]} exited ${code}${stderr.trim() ? `: ${stderr.trim()}` : ""}`);
}

async function renderClip(): Promise<string> {
	fs.mkdirSync(SOUNDS, { recursive: true });
	// Written under a hidden name, then renamed: no session ever plays a half-written file.
	const tmp = path.join(SOUNDS, `.attention-${process.pid}.m4a`);
	await run(["say", "-v", VOICE, "--file-format=m4af", "--data-format=aac", "-o", tmp, LINE]);
	const clip = path.join(SOUNDS, DEFAULT_CLIP);
	fs.renameSync(tmp, clip);
	return clip;
}

export default function extension(pi: ExtensionAPI) {
	if (process.platform !== "darwin") return; // `say` and `afplay` are macOS tools
	attentionSound(pi, {
		env: process.env,
		now: Date.now,
		play: async () => run(["afplay", chooseClip(process.env, SOUNDS) ?? (await renderClip())]),
	});
}
