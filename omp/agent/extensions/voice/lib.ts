// Pure helpers shared by the capture extension (index.ts), the source readers
// (collect.ts) and the command line (cli.ts). No I/O here except path lookup.
import * as os from "node:os";
import * as path from "node:path";

/** Where the private data lives; read on every call so tests can point it elsewhere. */
export function voiceDir(): string {
	return process.env.VOICE_DIR ?? path.join(os.homedir(), ".omp", "voice");
}

// The rails: text matching any of these never reaches the log, the model or the profile.
const SECRETS = [
	/\b(?:sk|pk|rk|ghp|gho|ghs|ghu|ghr|github_pat|glpat|hf|npm|pypi|xox[abprs]|xapp|AKIA|ASIA|AIza|whsec|shpat)[-_A-Za-z0-9]{16,}/,
	/\b[A-Fa-f0-9]{32,}\b/,
	// Long token-like runs; URLs with long slugs are dropped too, which is fine.
	/\b[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9])/,
	/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./,
	/\b(?:\d[ -]?){13,19}\b/,
	// Also env-style names: DB_PASSWORD=…, GITHUB_TOKEN=…, client_secret: …
	/(?<![A-Za-z0-9])(password|passwd|passcode|secret|token|api[_ -]?key)(?:_\w+)?\s*(?:is\s*)?[:=]\s*\S+/i,
	/\b(password|passwd|passcode)\s+is\s+\S+/i,
	/\b(otp|2fa|verification code|security code)\b.{0,24}\b\d{4,8}\b/i,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
	// Credentials inside a URL (scheme://user:password@host) or a curl call (curl -u user:password)
	/\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i,
	/(?:^|\s)-u\s+\S+:\S+/,
];

export function looksSecret(text: string): boolean {
	return SECRETS.some(re => re.test(text));
}

/** omp input that is not writing: a /command, a !shell command or a $ Python line. */
export function isCommand(text: string): boolean {
	return /^\s*(?:[/!]|\$\$?\s)/.test(text);
}

/** An omp prompt that counts as the owner's own writing: short, typed, no commands or pastes. */
export function ownPrompt(text: string): boolean {
	const t = text.trim();
	return (
		t.length > 0 &&
		t.length <= 1000 &&
		!t.includes("```") &&
		!isCommand(t) &&
		t[0] !== "<" &&
		t.split("\n").length <= 6 &&
		!looksSecret(t)
	);
}

const FRONT_MATTER = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/** The prose of a Markdown or Markdoc post. */
export function stripMarkup(raw: string): string {
	return raw
		.replace(/\r\n/g, "\n")
		.replace(FRONT_MATTER, "")
		.replace(/^[ \t]*```[\s\S]*?^[ \t]*```[^\n]*\n?/gm, "")
		.replace(/\{%[\s\S]*?%\}/g, "")
		.replace(/^[ \t]*!\[.*$/gm, "")
		.replace(/<[^>\n]+>/g, "")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^[ \t]*(?:#{1,6}|>+|[-*])(?:[ \t]+|$)/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function isDraftFile(raw: string): boolean {
	const fm = raw.replace(/\r\n/g, "\n").match(FRONT_MATTER);
	return !!fm && /^draft:\s*["']?(?:true|yes|on)["']?\s*(?:#.*)?$/im.test(fm[1]);
}

/** A GitHub comment body without quoted lines and code. */
export function githubText(body: string): string {
	return body
		.replace(/\r\n/g, "\n")
		.replace(/^[ \t]*```[\s\S]*?^[ \t]*```[^\n]*\n?/gm, "")
		.replace(/^[ \t]*>.*(?:\n|$)/gm, "")
		.trim();
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

const DRAFTED = /\b(AI assistance|Claude|Anthropic|Codex|OpenAI|Copilot|ChatGPT|LLM|generated|drafted)\b/i;

/**
 * A comment the owner wrote himself: not on his own repos (agents write there),
 * written and last edited before `until` (drafts may have gone out under his
 * name after it), and with no sign of being drafted.
 */
export function ownGithubComment(
	c: { body: string; createdAt: string; lastEditedAt?: string | null; owner: string },
	login: string,
	until: string,
): boolean {
	return (
		c.owner.toLowerCase() !== login.toLowerCase() &&
		(c.lastEditedAt ?? c.createdAt) < `${until}T00:00:00Z` &&
		c.body.length <= 1500 &&
		!DRAFTED.test(c.body) &&
		!looksSecret(c.body) &&
		wordCount(githubText(c.body)) >= 3
	);
}

export type KeyCounts = { typed: number; pasted: number; erased: number };

/** One terminal-input chunk as omp delivers it: a key's bytes, or a bracketed paste. */
export function classifyKeys(data: string): KeyCounts {
	const counts = { typed: 0, pasted: 0, erased: 0 };
	if (data.startsWith("\x1b[200~")) {
		counts.pasted = [...data.slice(6).replace(/\x1b\[201~$/, "")].length;
	} else if (
		data === "\x7f" ||
		data === "\x08" ||
		data === "\x17" ||
		// kitty keyboard protocol: backspace, and ctrl+w / ctrl+u
		/^\x1b\[(?:127|8)(?:;\d+)?u$/.test(data) ||
		/^\x1b\[(?:119|117);5u$/.test(data)
	) {
		counts.erased = 1;
	} else {
		const kitty = data.match(/^\x1b\[(\d+)(?::\d*)*(?:;[12])?u$/);
		const code = kitty ? Number(kitty[1]) : [...data].length === 1 ? data.codePointAt(0)! : -1;
		// Codes from 0xE000 are kitty's functional keys (keypad Enter, F-keys).
		if (code >= 0x20 && code !== 0x7f && code < 0xe000) counts.typed = 1;
	}
	return counts;
}

export type TypingRecord = { at: number; text: string; typed: number; pasted: number; erased: number; activeMs: number };

function median(values: number[]): number {
	const s = [...values].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function typingStats(
	records: TypingRecord[],
): { records: number; charsPerSec: number; erasedPer100: number; medianLength: number } | undefined {
	const usable = records.filter(r => r.typed >= 10 && r.activeMs >= 1000);
	if (usable.length < 10) return undefined;
	const typed = usable.reduce((n, r) => n + r.typed, 0);
	const erased = usable.reduce((n, r) => n + r.erased, 0);
	return {
		records: usable.length,
		charsPerSec: round1(median(usable.map(r => r.typed / (r.activeMs / 1000)))),
		erasedPer100: round1((100 * erased) / typed),
		medianLength: median(usable.map(r => r.text.length)),
	};
}

/**
 * Text typed fresh in the prompt box. Judged by how much of the text was not
 * typed, because some pastes and dictation reach omp without passing the key
 * listener: recalled, pasted or dictated text does not count.
 */
export function ownTyping(r: TypingRecord): boolean {
	const n = [...r.text.trim()].length;
	const untyped = Math.max(r.pasted, n - r.typed);
	return r.typed >= 1 && untyped / n <= 0.3 && ownPrompt(r.text);
}

const words = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
		.split(" ")
		.filter(Boolean);

const HEADINGS = ["## Voice", "## Places", "## Typing", "## Never"];
const SHINGLE = 8;
const LINK_OR_FENCE = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\]\(|\bmailto:|```|~~~/i;

/** The first run of 8 words that `text` shares with a private sample, normalized. */
function copiedRun(text: string, privateTexts: string[]): string | undefined {
	const own = words(text);
	const shingles = new Set<string>();
	for (let i = 0; i + SHINGLE <= own.length; i++) shingles.add(own.slice(i, i + SHINGLE).join(" "));
	for (const sample of privateTexts) {
		const w = words(sample);
		for (let i = 0; i + SHINGLE <= w.length; i++) {
			const s = w.slice(i, i + SHINGLE).join(" ");
			if (shingles.has(s)) return s;
		}
	}
	return undefined;
}

/** Rules for any model text that leaves the refresh: no secrets, links, code or private copies. */
function contentViolations(text: string, privateTexts: string[], what: string): string[] {
	const violations: string[] = [];
	if (looksSecret(text)) violations.push(`${what} contains text that looks like a secret`);
	if (LINK_OR_FENCE.test(text)) violations.push(`${what} contains a URL or code fence`);
	const copied = copiedRun(text, privateTexts);
	if (copied) violations.push(`${what} copies ${SHINGLE} words from a private sample: "${copied}"`);
	return violations;
}

/** What is wrong with a candidate profile; empty when it is fine to use. */
export function checkProfile(profile: string, name: string, privateTexts: string[]): string[] {
	const violations: string[] = [];
	const lines = profile.split("\n").map(l => l.trim());
	const title = `# How ${name} writes`;
	if (lines.find(Boolean) !== title) violations.push(`the first line must be "${title}"`);
	for (const h of HEADINGS) if (!lines.includes(h)) violations.push(`missing heading "${h}"`);
	if (profile.length > 7000) violations.push(`longer than 7000 characters (${profile.length})`);
	violations.push(...contentViolations(profile, privateTexts, "the profile"));
	return violations;
}

/** What is wrong with the change bullets; they reach the log and a notification. */
export function checkChanges(changes: string[], privateTexts: string[]): string[] {
	return contentViolations(changes.join("\n"), privateTexts, "the change list");
}

const MARKER = "=====CHANGES=====";

export function parseModelOutput(stdout: string): { profile: string; changes: string[] } | undefined {
	const lines = stdout.replace(/\r\n/g, "\n").split("\n");
	const at = lines.map(l => l.trim()).lastIndexOf(MARKER);
	if (at < 0) return undefined;
	const changes = lines
		.slice(at + 1)
		.filter(l => l.startsWith("- "))
		.map(l => l.slice(2).trim())
		.slice(0, 5);
	if (!changes.length) return undefined;
	return { profile: lines.slice(0, at).join("\n").trim(), changes };
}

/** The latest Sunday 20:00 (local time) at or before `now`: when this week's refresh fell due. */
export function lastRefreshDue(now: Date): number {
	const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay(), 20);
	if (due > now) due.setDate(due.getDate() - 7);
	return due.getTime();
}

/** False only when `pmset -g systemstate` shows a dark wake (no Graphics): the Mac sleeps again within seconds. Unreadable output counts as awake. */
export function fullWake(systemstate: string): boolean {
	const caps = systemstate.match(/^Current System Capabilities are:(.*)$/m);
	return !caps || /\bGraphics\b/.test(caps[1]);
}

/** What omp said went wrong: its first stderr line that is not the startup note or progress, else its last line; at most 300 characters. */
export function ompError(stderr: string): string {
	const lines = stderr.split("\n").map(l => l.trim()).filter(Boolean);
	const line = lines.find(l => !/^(?:Note:|Working\.\.\.|Retrying \()/.test(l)) ?? lines.at(-1) ?? "";
	return line.slice(0, 300);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as YYYYMMDDTHHMMSS, the name of a saved version. */
export function stamp(d = new Date()): string {
	return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
