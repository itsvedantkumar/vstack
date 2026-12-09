// Sessions start in plan mode (plan.defaultOnStartup). A session started with
// no project (in ~/Projects itself, in ~, or in the temp dir omp switches to
// when launched from ~) has its first job in routing the request to a project
// folder and handing off with the project-tab skill, which needs writes plan
// mode blocks. So there this leaves plan mode; the handed-off session starts
// in the project folder, in plan mode. `ctx.sessionModes` exists only in the
// interactive TUI main session, so headless runs are untouched.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const RETRY_MS = 250;
const MAX_RETRIES = 40; // ~10 s: plan mode is applied after session_start

function real(p: string): string {
	try {
		return fs.realpathSync(p);
	} catch {
		return path.resolve(p);
	}
}

export default function projectRoot(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		const home = os.homedir();
		const roots = new Set(
			[path.join(home, "Projects"), home, path.join(home, "tmp"), "/tmp", "/var/tmp", os.tmpdir()].map(real),
		);
		if (!ctx.sessionModes || !roots.has(real(ctx.cwd))) return;
		const attempt = async (retriesLeft: number) => {
			const modes = ctx.sessionModes;
			if (!modes) return;
			if (modes.getState().plan.status === "active") {
				const result = await modes.set({ mode: "plan", action: "exit" });
				if (result.ok || result.code !== "busy") return;
			}
			if (retriesLeft > 0) ctx.setTimeout(() => attempt(retriesLeft - 1), RETRY_MS);
		};
		ctx.setTimeout(() => attempt(MAX_RETRIES), RETRY_MS);
	});
}
