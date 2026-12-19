// voice capture: counts how the owner types in omp's prompt box and logs each
// submitted prompt with those counts to ~/.omp/voice/typing.jsonl (private,
// never mirrored). `voice refresh` learns from it. Keys are only counted
// (typed, pasted, erased, active time); no key is stored, and input is never
// changed. Runs only in the interactive main session; commands and text that
// looks like a secret are never written.
import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { classifyKeys, isCommand, looksSecret, voiceDir } from "./lib";

// Gaps longer than this between keys are pauses, not typing time.
const PAUSE_MS = 3000;

export interface CaptureDeps {
	now: () => number;
	append: (line: string) => void;
}

export function voiceCapture(pi: ExtensionAPI, deps: CaptureDeps): void {
	let typed = 0;
	let pasted = 0;
	let erased = 0;
	let activeMs = 0;
	let lastKey: number | undefined;
	let unsubscribe: (() => void) | undefined;
	let broken = false;

	const listen = (ctx: ExtensionContext) => {
		unsubscribe = ctx.ui.onTerminalInput(data => {
			const k = classifyKeys(data);
			if (k.typed || k.pasted || k.erased) {
				const t = deps.now();
				if (lastKey !== undefined && t - lastKey < PAUSE_MS) activeMs += t - lastKey;
				lastKey = t;
				typed += k.typed;
				pasted += k.pasted;
				erased += k.erased;
			}
			return undefined;
		});
	};
	const interactive = (ctx: ExtensionContext) => !!ctx.sessionModes && !!ctx.ui?.onTerminalInput;
	pi.on("session_start", (_event, ctx) => {
		if (!interactive(ctx)) return;
		unsubscribe?.();
		listen(ctx);
	});
	// On /new and /resume omp sets terminal listeners aside, then drops them once
	// the switch succeeds or restores them when it fails, so the old one is left
	// to omp. A fork keeps them.
	pi.on("session_switch", (event, ctx) => {
		if (!interactive(ctx) || (event.reason === "fork" && unsubscribe)) return;
		listen(ctx);
	});

	pi.on("input", (event, ctx) => {
		const counts = { typed, pasted, erased, activeMs };
		typed = pasted = erased = activeMs = 0;
		lastKey = undefined;
		if (!unsubscribe || broken || event.source !== "interactive") return;
		const text = event.text;
		if (!text.trim() || isCommand(text) || looksSecret(text)) return;
		try {
			deps.append(JSON.stringify({ at: deps.now(), text, ...counts }));
		} catch (error) {
			broken = true;
			const reason = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`voice: could not write the typing log (${reason}); capture is off for this session`, "warning");
		}
	});
}

export function appendTypingLine(line: string): void {
	const dir = voiceDir();
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.chmodSync(dir, 0o700);
	const file = path.join(dir, "typing.jsonl");
	fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
	fs.chmodSync(file, 0o600);
}

export default function extension(pi: ExtensionAPI) {
	voiceCapture(pi, { now: Date.now, append: appendTypingLine });
}
