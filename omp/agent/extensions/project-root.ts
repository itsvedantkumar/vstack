// Sessions start in plan mode (plan.defaultOnStartup). A session started in
// ~/Projects itself (or ~) has no project yet: its first job is routing the
// request to a project folder and handing off with the project-tab skill,
// which needs writes plan mode blocks. So in those folders this leaves plan
// mode; the handed-off session starts in the project folder, in plan mode.
// `ctx.sessionModes` exists only in the interactive TUI main session.
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const RETRY_MS = 250;
const MAX_RETRIES = 40;

export default function projectRoot(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		const home = os.homedir();
		const cwd = path.resolve(ctx.cwd);
		if (!ctx.sessionModes || (cwd !== path.join(home, "Projects") && cwd !== home)) return;
		const attempt = async (retriesLeft: number) => {
			const modes = ctx.sessionModes;
			if (!modes || modes.getState().plan !== "active") return;
			const result = await modes.set({ mode: "plan", action: "exit" });
			if (!result.ok && result.code === "busy" && retriesLeft > 0) {
				ctx.setTimeout(() => attempt(retriesLeft - 1), RETRY_MS);
			}
		};
		ctx.setTimeout(() => attempt(MAX_RETRIES), RETRY_MS);
	});
}
