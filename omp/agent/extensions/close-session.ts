// `close_session` tool: files the current session under its project folder
// (a repo in ~/Projects/<name> or a category in ~/Projects/misc/<category>),
// exits omp, then closes the Ghostty tab it ran in. The agent calls it only
// after the user picked "Close session" (see ~/.omp/agent/AGENTS.md).
// Idle prompt: an interactive session left idle for an hour asks whether to
// close it; "Close" hands the agent "Close the session." so it picks the folder.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const PROJECTS = path.join(os.homedir(), "Projects");
const IDLE_MS = Number(process.env.OMP_IDLE_CLOSE_MS) || 60 * 60 * 1000;
const CLOSE = "Close session (transcript stays saved; resume with omp --resume)";
const KEEP = "Keep working";

function parentPid(pid: number): number | undefined {
	const out = spawnSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
	return out ? Number(out) : undefined;
}

function command(pid: number): string {
	return spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
}

// The tab's shell is omp's parent when Ghostty spawned it through `login`
// (Ghostty -> login -> shell -> omp). Anything else (a script, tmux, another
// terminal) is not a tab this tool owns, so it leaves it alone.
function ghosttyTabShell(): number | undefined {
	const shell = process.ppid;
	const login = parentPid(shell);
	if (!login || !command(login).startsWith("/usr/bin/login")) return undefined;
	const terminal = parentPid(login);
	if (!terminal || !command(terminal).includes("Ghostty.app")) return undefined;
	return shell;
}

export default function closeSession(pi: ExtensionAPI) {
	const z = pi.zod;

	let idleTimer: Timer | undefined;
	let prompt: AbortController | undefined;
	const disarm = (ctx: ExtensionContext) => {
		if (idleTimer) ctx.clearTimer(idleTimer);
		idleTimer = undefined;
		prompt?.abort();
		prompt = undefined;
	};
	pi.on("agent_start", (_event, ctx) => disarm(ctx));
	pi.on("input", (_event, ctx) => disarm(ctx));
	pi.on("agent_end", (_event, ctx) => {
		// Top-level interactive sessions only: sessionModes is absent in subagents and headless runs.
		if (!ctx.hasUI || !ctx.sessionModes) return;
		disarm(ctx);
		idleTimer = ctx.setTimeout(async () => {
			idleTimer = undefined;
			if (!ctx.isIdle()) return;
			prompt = new AbortController();
			const choice = await ctx.ui.select("Idle for an hour. Close this session?", [CLOSE, KEEP], {
				signal: prompt.signal,
				initialIndex: 1,
			});
			prompt = undefined;
			if (choice === CLOSE) await pi.sendUserMessage("Close the session.");
		}, IDLE_MS);
	});

	pi.registerTool({
		name: "close_session",
		label: "Close Session",
		description:
			"Files this session under its project folder, exits omp and closes its terminal tab. Call ONLY after the user chose to close the session. `folder` is the session's category: an existing directory inside ~/Projects (a repo like ~/Projects/vedant.to, or ~/Projects/misc/<category>). Create the folder and its .omp/AGENTS.md first if new.",
		parameters: z.object({ folder: z.string() }),
		approval: "write",
		loadMode: "essential",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const folder = path.resolve(params.folder.replace(/^~(?=\/|$)/, os.homedir()));
			const rel = path.relative(PROJECTS, folder);
			if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`${folder} is not inside ${PROJECTS}`);
			if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${folder} does not exist`);

			// ReadonlySessionManager hides moveTo; the runtime object is the full SessionManager (same move as /move).
			const sm = ctx.sessionManager as unknown as { getCwd(): string; moveTo(cwd: string): Promise<void> };
			const from = sm.getCwd();
			if (path.resolve(from) !== folder) await sm.moveTo(folder);

			const shell = ghosttyTabShell();
			if (shell) {
				// Detached: outlives omp, waits for it to exit, then hangs up the tab's
				// shell so Ghostty closes the tab.
				spawn("/bin/sh", ["-c", `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done; kill -HUP ${shell}`], {
					detached: true,
					stdio: "ignore",
				}).unref();
			}
			// Let this result reach the session file before exiting.
			ctx.setTimeout(() => ctx.shutdown(), 500);
			const filed = path.resolve(from) === folder ? `kept in ${folder}` : `moved from ${from} to ${folder}`;
			return {
				content: [
					{
						type: "text",
						text: `Session ${filed}. omp is exiting${shell ? "; the tab closes after it" : "; not a Ghostty tab, so no tab was closed"}.`,
					},
				],
				details: { from, folder, tabShell: shell },
			};
		},
	});
}
