// Runs Impeccable's design checker on every screen file the agent writes or edits.
//
// Impeccable ships this for other agents, not for omp. Its engine does the judging; this feeds it:
// 1. After a successful `write` or `edit` of a screen file, the findings join the tool result.
// 2. When the main session's run ends after such an edit, the engine's slower pass over the files
//    of the session may continue the run, once. omp has no such event for subagents.
//
// The engine keeps a cache in the project (`.impeccable/`) and edits `.git/info/exclude`. It works
// the same without them, so it runs under `sandbox-exec`: no network, writes to `~/.impeccable` only.
// Any failure (not installed, no sandbox, too slow, odd output) leaves omp as it was.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export interface ImpeccableCheckDeps {
	home: string;
	/** Longest wait for one tool call, all its files together. */
	editLimitMs: number;
	/** Longest wait at the end of a run; omp drops a handler after 30 s. */
	stopLimitMs: number;
}

const SCREEN_FILE = /\.(html?|css|scss|sass|less|tsx|jsx|vue|svelte|astro)$/i;
/** The owner's own site and its worktrees: their design is not to be touched. */
const SKIPPED_PROJECTS = ["vedant.to", "vedant.to-wt"];
const SANDBOX = [
	"(version 1)",
	"(allow default)",
	"(deny network*)",
	"(deny file-write*)",
	'(allow file-write* (subpath (param "STATE")) (literal "/dev/null"))',
].join("");
const REPLY_AGAIN =
	"After dealing with these, give your final reply again in full, updated: the reader may see only the last message.";

/** The files a successful call left on disk, from the details omp's `write` and `edit` report. */
function changedFiles(details: unknown): string[] {
	const result = details as
		| { resolvedPath?: string; path?: string; perFileResults?: { path?: string; op?: string; isError?: boolean }[] }
		| undefined;
	const entries: { path?: string; op?: string; isError?: boolean }[] = result?.perFileResults ?? [
		{ ...result, path: result?.path ?? result?.resolvedPath },
	];
	return entries.flatMap(entry => (entry.path && entry.op !== "delete" && !entry.isError ? [entry.path] : []));
}

/** Follows links, so a link into a skipped project is skipped too. Throws when the file is gone. */
function isSkipped(file: string, home: string): boolean {
	const projects = path.join(fs.realpathSync.native(home), "Projects");
	const [project] = path.relative(projects, fs.realpathSync.native(file)).split(path.sep);
	return SKIPPED_PROJECTS.includes(project);
}

/** Sends one event to the engine; its findings, or undefined when it has none or cannot answer. */
async function askEngine(home: string, event: { cwd: string } & Record<string, unknown>, signal: AbortSignal): Promise<string | undefined> {
	const launcher = path.join(home, ".omp/agent/skills/impeccable/scripts/impeccable");
	if (signal.aborted || !fs.existsSync(launcher)) return undefined;
	const state = path.join(home, ".impeccable");
	fs.mkdirSync(state, { recursive: true });
	const engine = Bun.spawn(["/usr/bin/sandbox-exec", "-D", `STATE=${fs.realpathSync(state)}`, "-p", SANDBOX, launcher, "hook"], {
		cwd: event.cwd,
		env: {
			...process.env,
			// The name the engine knows omp's parent project by; it selects the answer format read below.
			IMPECCABLE_HOOK_HARNESS: "pi",
			IMPECCABLE_HOOK_SESSION_DIR: path.join(state, "hook-sessions"),
			IMPECCABLE_HOOK_CLAIM_DIR: path.join(state, "hook-claims"),
		},
		stdin: Buffer.from(JSON.stringify(event)),
		stdout: "pipe",
		stderr: "ignore",
		signal,
		killSignal: "SIGKILL",
	});
	// A process the launcher left behind can hold the output open after the kill, so the wait has its own end.
	const cutOff = Promise.withResolvers<string>();
	signal.addEventListener("abort", () => cutOff.resolve(""), { once: true });
	const answer = JSON.parse((await Promise.race([new Response(engine.stdout).text(), cutOff.promise])) || "null");
	const text = answer?.decision === "block" ? answer.reason : answer?.hookSpecificOutput?.additionalContext;
	return typeof text === "string" && text ? text : undefined;
}

export function impeccableCheck(pi: ExtensionAPI, { home, editLimitMs, stopLimitMs }: ImpeccableCheckDeps): void {
	/** A screen file was checked since the last end-of-turn pass. */
	let touched = false;
	/** The current run was already continued once. */
	let continued = false;

	pi.on("tool_result", async (event, ctx) => {
		if (event.isError || (event.toolName !== "write" && event.toolName !== "edit")) return;
		const files = changedFiles(event.details).filter(file => SCREEN_FILE.test(file));
		if (files.length === 0) return;
		const limit = AbortSignal.timeout(editLimitMs);
		const findings: string[] = [];
		// One after the other: the engine shortens its closing advice once a session has seen it.
		for (const [index, name] of files.entries()) {
			const file = path.resolve(ctx.cwd, name);
			try {
				if (isSkipped(file, home)) continue;
				touched = true;
				const text = await askEngine(
					home,
					{
						hook_event_name: "PostToolUse",
						cwd: ctx.cwd,
						session_id: ctx.sessionManager.getSessionId(),
						tool_use_id: `${event.toolCallId}:${index}`,
						tool_name: event.toolName === "write" ? "Write" : "Edit",
						tool_input: { file_path: file },
					},
					limit,
				);
				if (text) findings.push(text);
			} catch {
				// Unchecked is fine; a broken edit result is not.
			}
		}
		if (findings.length === 0) return;
		return { content: [...event.content, ...findings.map(text => ({ type: "text" as const, text }))] };
	});

	pi.on("session_stop", async (event, ctx) => {
		if (!event.stop_hook_active) continued = false;
		const last = event.last_assistant_message;
		if (last?.role === "assistant" && last.stopReason !== "stop") return;
		if (!touched || event.signal.aborted) return;
		touched = false;
		if (continued) return;
		try {
			const text = await askEngine(
				home,
				{ hook_event_name: "Stop", cwd: ctx.cwd, session_id: ctx.sessionManager.getSessionId(), stop_hook_active: false },
				AbortSignal.any([event.signal, AbortSignal.timeout(stopLimitMs)]),
			);
			if (!text) return;
			continued = true;
			return { continue: true, additionalContext: `${text}\n\n${REPLY_AGAIN}` };
		} catch {
			return;
		}
	});
}

export default function extension(pi: ExtensionAPI) {
	impeccableCheck(pi, { home: os.homedir(), editLimitMs: 5_000, stopLimitMs: 20_000 });
}
