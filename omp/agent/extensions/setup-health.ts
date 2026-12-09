// Surfaces the machine setup's health at session start. setup-doctor (run
// weekly by setup-upgrade, or by hand) writes ~/.local/state/setup/doctor.txt:
// first line "ok" or "fail <count>", then one failure per line. A failing or
// stale (8+ days) result becomes a warning in the TUI; an ok result is silent.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const STALE_DAYS = 8;

export default function setupHealth(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		const stateDir = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
		const file = path.join(stateDir, "setup", "doctor.txt");
		let text: string;
		let ageDays: number;
		try {
			text = fs.readFileSync(file, "utf8");
			ageDays = (Date.now() - fs.statSync(file).mtimeMs) / 86_400_000;
		} catch {
			return; // never run on this machine
		}
		const [status = "", ...problems] = text.trim().split("\n");
		if (status.startsWith("fail")) {
			const shown = problems.slice(0, 3).join("; ");
			const more = problems.length > 3 ? ` (+${problems.length - 3} more)` : "";
			ctx.ui.notify(`Setup: ${shown}${more}. Run setup-doctor.`, "warning");
		} else if (ageDays > STALE_DAYS) {
			ctx.ui.notify(`Setup not checked for ${Math.floor(ageDays)} days. Run setup-upgrade.`, "warning");
		}
	});
}
