// voice: learns how the owner writes and keeps a profile of it in ~/.omp/voice.
// Run through ~/.local/bin/voice; `voice` with no command prints the usage.
//
// Environment (tests and development): VOICE_DIR, VOICE_HISTORY_DB, VOICE_OMP_BIN,
// VOICE_GH_BIN, VOICE_MODEL, VOICE_MODEL_TIMEOUT_MS, VOICE_ONLINE_WAIT_MS,
// VOICE_SLEEP_GAP_MS, and VOICE_NOTIFY=0 to silence notifications.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Collected, type Config, collect, type Item, type Source } from "./collect";
import { checkChanges, checkProfile, fullWake, lastRefreshDue, ompError, parseModelOutput, stamp, typingStats, voiceDir } from "./lib";

const USAGE = `usage: voice <command>
  refresh [--force] [--dry-run] [--seed FILE] [--scheduled]
                        relearn the profile from writing added since the last refresh
  show                  print the profile
  status                profile, saved versions, samples, typing log and schedule
  note <text>           a correction the next refresh applies
  rollback [version]    restore a saved profile (default: the newest)
  schedule              refresh weekly from Sunday 20:00 via launchd, retried hourly until it succeeds
  unschedule            stop the weekly refresh`;
const CONFIG_EXAMPLE = '{"name": "Your Name", "site_dirs": ["~/site/content/posts"], "github_login": "you", "github_until": "2026-01-01"}';
const LABEL = "com.itsvedantkumar.voice-refresh";
const MIN_ITEMS = 20;
const CAPS: Record<Source, number> = { prompts: 70_000, site: 60_000, github: 30_000 };
// Two model calls at most, so a lock older than this belongs to a run that died.
const LOCK_STALE_MS = 60 * 60_000;
// Written when a scheduled run fails. The job is hourly, so 23 hours means the same hour the next day.
const FAILED = "last-failure";
const RETRY_AFTER_FAILURE_MS = 23 * 60 * 60_000;
const MODEL_HOST = "api.anthropic.com";
// A one-turn run must not write to long-term memory or start the advisors.
const OVERLAY = "mnemopi:\n  autoRetain: false\nadvisor:\n  enabled: false\n";

class Exit extends Error {
	constructor(
		message: string,
		readonly code: number,
	) {
		super(message);
	}
}

/** The run could not happen now; a scheduled one tries again at the next hour. */
class Postponed extends Exit {
	constructor(message: string) {
		super(message, 1);
	}
}

let scheduled = false;
const pad = (n: number) => String(n).padStart(2, "0");
function localIso(d = new Date()): string {
	const off = -d.getTimezoneOffset();
	const sign = off >= 0 ? "+" : "-";
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}${pad(Math.abs(off) % 60)}`;
}
// A scheduled run writes to a log file, so each line carries its time.
const log = (line: string) => console.log(scheduled ? `${localIso()} ${line}` : line);
const firstLine = (text: string) => text.trim().split("\n")[0] ?? "";

// Everything in the data directory is readable by the owner only.
function ensureDir(dir: string): void {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.chmodSync(dir, 0o700);
}
function writePrivate(file: string, text: string): void {
	fs.writeFileSync(file, text, { mode: 0o600 });
	fs.chmodSync(file, 0o600);
}
function appendPrivate(file: string, text: string): void {
	fs.appendFileSync(file, text, { mode: 0o600 });
	fs.chmodSync(file, 0o600);
}
const readIf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);

function loadConfig(dir: string): Config {
	const file = path.join(dir, "config.json");
	const raw = readIf(file);
	if (raw === undefined) throw new Exit(`no config at ${file}; create it, for example:\n${CONFIG_EXAMPLE}`, 2);
	let cfg: Record<string, unknown>;
	try {
		cfg = JSON.parse(raw);
	} catch (error) {
		throw new Exit(`${file} is not valid JSON: ${error instanceof Error ? error.message : error}`, 2);
	}
	const bad = (why: string) => new Exit(`${file}: ${why}`, 2);
	if (typeof cfg.name !== "string" || !cfg.name.trim()) throw bad('"name" must be a non-empty string');
	if (cfg.site_dirs !== undefined && !(Array.isArray(cfg.site_dirs) && cfg.site_dirs.every(d => typeof d === "string")))
		throw bad('"site_dirs" must be a list of folders');
	if (cfg.github_login !== undefined) {
		if (typeof cfg.github_login !== "string" || !cfg.github_login) throw bad('"github_login" must be a string');
		if (typeof cfg.github_until !== "string" || !/^\d{4}-\d\d-\d\d$/.test(cfg.github_until))
			throw bad('"github_until" (YYYY-MM-DD) is required with "github_login": drafts sent under your name after this date must not be learned from');
	}
	return cfg as Config;
}

type State = { lastRefreshAt: number; lastCheckAt: number; counts: Record<string, number>; dropped: Record<string, number>; model: string };

function loadState(dir: string): State {
	const empty: State = { lastRefreshAt: 0, lastCheckAt: 0, counts: {}, dropped: {}, model: "" };
	const raw = readIf(path.join(dir, "state.json"));
	if (!raw) return empty;
	try {
		return { ...empty, ...JSON.parse(raw) };
	} catch {
		// A damaged state only costs one extra model call.
		return empty;
	}
}

/** Records a completed check, which also ends the pause after a failed run. */
function saveState(dir: string, state: State): void {
	writePrivate(path.join(dir, "state.json"), JSON.stringify(state, null, 2));
	fs.rmSync(path.join(dir, FAILED), { force: true });
}

/** versions/<stamp>.md, with -1, -2 … when a version was saved in the same second. */
function newVersionPath(dir: string): string {
	const versions = path.join(dir, "versions");
	ensureDir(versions);
	const base = stamp();
	let name = `${base}.md`;
	for (let i = 1; fs.existsSync(path.join(versions, name)); i++) name = `${base}-${i}.md`;
	return path.join(versions, name);
}

/** Saved versions, oldest first. */
function listVersions(dir: string): string[] {
	const versions = path.join(dir, "versions");
	if (!fs.existsSync(versions)) return [];
	const key = (f: string) => f.replace(/\.md$/, "");
	return fs
		.readdirSync(versions)
		.filter(f => f.endsWith(".md"))
		.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function notify(text: string, title: string): void {
	if (process.env.VOICE_NOTIFY === "0") return;
	// The text can be model output, so it travels as an argument, never as script.
	Bun.spawnSync(
		["osascript", "-e", "on run argv", "-e", "display notification (item 1 of argv) with title (item 2 of argv)", "-e", "end run", "--", text, title],
		{ stdout: "ignore", stderr: "ignore" },
	);
}

function lock(dir: string): () => void {
	const lockDir = path.join(dir, ".lock");
	const pidFile = path.join(lockDir, "pid");
	try {
		fs.mkdirSync(lockDir);
	} catch {
		// A lock whose process is gone, or that is older than any run, was left by a run that was killed.
		const pid = Number(readIf(pidFile));
		let alive = Date.now() - fs.statSync(lockDir).mtimeMs < LOCK_STALE_MS;
		if (alive && pid) {
			try {
				process.kill(pid, 0);
			} catch {
				alive = false;
			}
		}
		if (alive) throw new Postponed("another refresh is running");
		fs.rmSync(lockDir, { recursive: true, force: true });
		fs.mkdirSync(lockDir);
	}
	fs.writeFileSync(pidFile, String(process.pid));
	return () => fs.rmSync(lockDir, { recursive: true, force: true });
}

function systemState(): string {
	try {
		return Bun.spawnSync(["pmset", "-g", "systemstate"], { stdout: "pipe", stderr: "ignore" }).stdout.toString();
	} catch {
		// Without pmset the Mac counts as awake: a job that never runs is worse,
		// and askModel still notices a sleep.
		return "";
	}
}

/** Waits for the network, which comes back some seconds after a wake. */
async function online(): Promise<boolean> {
	const waitMs = Number(process.env.VOICE_ONLINE_WAIT_MS) || 120_000;
	const deadline = Date.now() + waitMs;
	for (;;) {
		try {
			if (Bun.spawnSync(["nc", "-z", "-G", "5", MODEL_HOST, "443"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0) return true;
		} catch {
			// Without nc the model call itself reports what is wrong.
			return true;
		}
		if (Date.now() >= deadline) return false;
		await Bun.sleep(Math.min(5_000, waitMs / 10));
	}
}

function typingLine(c: Collected): string {
	const s = typingStats(c.typing);
	return s
		? `records ${s.records}, about ${s.charsPerSec} characters per second, ${s.erasedPer100} characters erased per 100 typed, median prompt ${s.medianLength} characters`
		: "not enough data";
}

/** Newest first; an item that would pass its source's cap is skipped, not cut. */
function capped(items: Item[]): Item[] {
	const used: Record<Source, number> = { prompts: 0, site: 0, github: 0 };
	return [...items]
		.sort((a, b) => b.at - a.at)
		.filter(i => {
			if (used[i.source] + i.text.length > CAPS[i.source]) return false;
			used[i.source] += i.text.length;
			return true;
		});
}

async function askModel(dir: string, prompt: string): Promise<string> {
	// Inside the private dir, so a run killed mid-call leaves the samples there,
	// not in the shared temp dir; the next refresh sweeps it.
	const work = path.join(dir, `.work-${process.pid}`);
	fs.rmSync(work, { recursive: true, force: true });
	ensureDir(work);
	try {
		const cwd = path.join(work, "cwd");
		fs.mkdirSync(cwd);
		const promptFile = path.join(work, "prompt.md");
		// omp reads any file named after an @ at the start of a word into the
		// call; a word joiner before each @ keeps sample text from naming files.
		writePrivate(promptFile, prompt.replace(/(^|[\s([{<"'`])@/g, "$1\u2060@"));
		const overlay = path.join(work, "overlay.yml");
		fs.writeFileSync(overlay, OVERLAY);
		// No tools, files, skills, rules, memory or session: the call can only return text.
		const argv = [
			process.env.VOICE_OMP_BIN || "omp",
			"-p",
			"--no-tools",
			"--no-session",
			"--no-title",
			"--no-context-files",
			"--no-skills",
			"--no-rules",
			"--model",
			process.env.VOICE_MODEL || "anthropic/claude-opus-5-6",
			"--thinking",
			"high",
			"--config",
			overlay,
			`@${promptFile}`,
		];
		const timeoutMs = Number(process.env.VOICE_MODEL_TIMEOUT_MS) || 15 * 60_000;
		const proc = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
		const sleepGapMs = Number(process.env.VOICE_SLEEP_GAP_MS) || 30_000;
		const tickMs = Math.min(1_000, timeoutMs);
		const started = Date.now();
		let last = started;
		let stopped: "slept" | "timeout" | undefined;
		const check = () => {
			const now = Date.now();
			// A tick this late means the process was frozen: the Mac slept and the connection is gone.
			if (now - last >= tickMs + sleepGapMs) stopped ??= "slept";
			else if (now - started >= timeoutMs) stopped ??= "timeout";
			last = now;
		};
		const timer = setInterval(() => {
			check();
			if (stopped) proc.kill("SIGKILL");
		}, tickMs);
		// Read while it runs, so a large output never blocks the child.
		const stdout = new Response(proc.stdout).text();
		const stderr = new Response(proc.stderr).text();
		const code = await proc.exited;
		clearInterval(timer);
		if (code === 0) return await stdout;
		// After a wake omp can give up on its dead connection before the next tick.
		check();
		// A child process that inherited the pipes may keep them open: do not wait for them.
		if (stopped === "slept") throw new Postponed("the Mac slept during the model call");
		if (stopped === "timeout") throw new Exit(`model call timed out after ${timeoutMs / 1000} s`, 1);
		throw new Exit(`model call failed: ${ompError(await stderr) || `omp exited ${code}`}`, 1);
	} finally {
		fs.rmSync(work, { recursive: true, force: true });
	}
}

async function refresh(args: string[]): Promise<void> {
	let force = false;
	let dry = false;
	let seed: string | undefined;
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a === "--force") force = true;
		else if (a === "--dry-run") dry = true;
		else if (a === "--scheduled") scheduled = true;
		else if (a === "--seed" && args[i + 1]) seed = args[++i];
		else throw new Exit(USAGE, 2);
	}
	const dir = voiceDir();
	if (scheduled) {
		// The job fires every hour: the week's refresh runs once, and a failed run waits a day.
		if (loadState(dir).lastCheckAt >= lastRefreshDue(new Date())) return;
		const failed = path.join(dir, FAILED);
		if (fs.existsSync(failed) && Date.now() - fs.statSync(failed).mtimeMs < RETRY_AFTER_FAILURE_MS) return;
	}
	const cfg = loadConfig(dir);
	if (seed !== undefined && !fs.existsSync(seed)) throw new Exit(`no seed file at ${seed}`, 2);
	ensureDir(dir);
	if (scheduled) {
		// launchd also starts the job in a maintenance wake and in the first seconds after a wake.
		if (!fullWake(systemState())) throw new Postponed("the Mac is not fully awake");
		if (!(await online())) throw new Postponed("no network");
	}
	const unlock = lock(dir);
	try {
		for (const f of fs.readdirSync(dir)) if (f.startsWith(".work-")) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
		const c = await collect(cfg, {
			gh: process.env.VOICE_GH_BIN || "gh",
			historyDb: process.env.VOICE_HISTORY_DB || path.join(os.homedir(), ".omp", "agent", "history.db"),
			voiceDir: dir,
		});
		for (const w of c.warnings) log(`warning: ${w}`);
		const state = loadState(dir);
		const counts: Record<Source, number> = { prompts: 0, site: 0, github: 0 };
		for (const i of c.items) counts[i.source]++;
		const fresh = c.items.filter(i => i.at > state.lastRefreshAt).length;
		if (dry) {
			const part = (s: Source) => `${s} ${counts[s]} (dropped ${c.dropped[s]})`;
			log(`${part("prompts")}, ${part("site")}, ${part("github")}, new since last refresh ${fresh}`);
			log(`typing: ${typingLine(c)}`);
			return;
		}
		if (c.items.length < MIN_ITEMS) throw new Exit(`only ${c.items.length} usable writing samples; need ${MIN_ITEMS}`, 1);

		const profileFile = path.join(dir, "profile.md");
		const current = readIf(profileFile);
		const now = Date.now();
		const feedbackFile = path.join(dir, "feedback.md");
		const newNote = fs.existsSync(feedbackFile) && fs.statSync(feedbackFile).mtimeMs > state.lastRefreshAt;
		if (!force && current !== undefined && fresh === 0 && !newNote) {
			saveState(dir, { ...state, lastCheckAt: now });
			log(`nothing new since ${new Date(state.lastRefreshAt).toISOString()}`);
			return;
		}

		const samples = capped(c.items);
		const values: Record<string, string> = {
			NAME: cfg.name,
			CURRENT_PROFILE: current ?? "(none yet)",
			SEED: current === undefined && seed ? fs.readFileSync(seed, "utf8").trim() : "(none)",
			FEEDBACK: readIf(feedbackFile)?.trim() || "(none)",
			TYPING_STATS: typingLine(c),
			PRIVATE_SAMPLES: samples
				.filter(i => i.source === "prompts")
				.map(i => `--- ${new Date(i.at).toISOString().slice(0, 10)}\n${i.text}`)
				.join("\n\n"),
			PUBLIC_SAMPLES:
				samples
					.filter(i => i.source !== "prompts")
					.map(i => `--- ${i.source} ${i.label}\n${i.text}`)
					.join("\n\n") || "(none)",
		};
		// One pass, so a sample that happens to contain {{…}} is never expanded.
		const template = fs.readFileSync(path.join(import.meta.dir, "prompt.md"), "utf8");
		const prompt = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, key: string) => values[key] ?? m);
		const privateTexts = c.items.filter(i => i.source === "prompts").map(i => i.text);

		const attempt = async (text: string) => {
			// The word joiners put before each @ in the samples must not reach the profile.
			const stdout = (await askModel(dir, text)).replace(/\u2060/g, "");
			const parsed = parseModelOutput(stdout);
			const violations = parsed
				? [...checkProfile(parsed.profile, cfg.name, privateTexts), ...checkChanges(parsed.changes, privateTexts)]
				: ["the answer must be the profile, a line =====CHANGES=====, then 2 to 5 lines starting with - "];
			return { stdout, parsed, violations };
		};
		let result = await attempt(prompt);
		if (result.violations.length) {
			result = await attempt(
				`${prompt}\n\n## Your last answer was rejected\n${result.violations.join("\n")}\nFix these and answer again in the same format.`,
			);
		}
		if (result.violations.length || !result.parsed) {
			writePrivate(
				path.join(dir, `rejected-${stamp()}.md`),
				`Rejected because:\n${result.violations.map(v => `- ${v}`).join("\n")}\n\n${result.stdout}`,
			);
			// The quoted words of a violation can be private: they stay in the file above.
			throw new Exit(`profile rejected: ${result.violations[0].replace(/:\s*".*"$/, "")}`, 1);
		}

		const { profile, changes } = result.parsed;
		if (current !== undefined) writePrivate(newVersionPath(dir), current);
		writePrivate(`${profileFile}.tmp`, profile);
		fs.renameSync(`${profileFile}.tmp`, profileFile);
		const dropped = c.dropped;
		const model = process.env.VOICE_MODEL || "anthropic/claude-opus-5-6";
		saveState(dir, { lastRefreshAt: now, lastCheckAt: now, counts, dropped, model });
		appendPrivate(path.join(dir, "changes.log"), `## ${new Date(now).toISOString()}\n${changes.map(b => `- ${b}`).join("\n")}\n\n`);
		log("profile updated:");
		for (const b of changes) log(`- ${b}`);
		if (scheduled) notify(changes[0].slice(0, 120), "voice: profile updated");
	} finally {
		unlock();
	}
}

function show(): void {
	const profile = readIf(path.join(voiceDir(), "profile.md"));
	if (profile === undefined) throw new Exit("no profile yet: run voice refresh", 1);
	console.log(profile);
}

function launchdLoaded(): boolean {
	return Bun.spawnSync(["launchctl", "list", LABEL], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
}

function status(): void {
	const dir = voiceDir();
	const profileFile = path.join(dir, "profile.md");
	if (fs.existsSync(profileFile)) {
		const st = fs.statSync(profileFile);
		const d = st.mtime;
		const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
		console.log(`profile: ${profileFile} (updated ${when}, ${(st.size / 1024).toFixed(1)} KB)`);
	} else {
		console.log("profile: none yet");
	}
	console.log(`versions: ${listVersions(dir).length}`);
	const state = loadState(dir);
	if (state.lastRefreshAt) {
		const n = (s: string) => state.counts[s] ?? 0;
		console.log(`samples at last refresh: prompts ${n("prompts")}, site ${n("site")}, github ${n("github")}`);
	}
	const typing = readIf(path.join(dir, "typing.jsonl")) ?? "";
	console.log(`typing log: ${typing.split("\n").filter(l => l.trim()).length} records`);
	console.log(`schedule: ${launchdLoaded() ? "loaded" : "not loaded"}`);
}

function note(words: string[]): void {
	const text = words.join(" ").trim();
	if (!text) throw new Exit("usage: voice note <what to change>", 2);
	const dir = voiceDir();
	ensureDir(dir);
	const d = new Date();
	appendPrivate(path.join(dir, "feedback.md"), `- ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}: ${text}\n`);
	console.log("noted; used from the next refresh");
}

function rollback(name?: string): void {
	const dir = voiceDir();
	const versions = listVersions(dir);
	const target = name ?? versions.at(-1);
	if (!target || !versions.includes(target)) throw new Exit(`no such version: ${target ?? "(none saved)"}`, 1);
	const profileFile = path.join(dir, "profile.md");
	const chosen = fs.readFileSync(path.join(dir, "versions", target), "utf8");
	// The profile being replaced is saved too, so a rollback can be undone.
	const current = readIf(profileFile);
	if (current !== undefined) writePrivate(newVersionPath(dir), current);
	writePrivate(`${profileFile}.tmp`, chosen);
	fs.renameSync(`${profileFile}.tmp`, profileFile);
	appendPrivate(path.join(dir, "changes.log"), `## ${new Date().toISOString()}\n- rolled back to ${target}\n\n`);
	console.log(`restored ${target}`);
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function schedule(remove: boolean): void {
	const home = os.homedir();
	const plist = path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
	const logFile = path.join(home, "Library", "Logs", "voice.log");
	const domain = `gui/${process.getuid?.()}`;
	Bun.spawnSync(["launchctl", "bootout", `${domain}/${LABEL}`], { stdout: "ignore", stderr: "ignore" });
	if (remove) {
		fs.rmSync(plist, { force: true });
		console.log(`removed ${LABEL}`);
		return;
	}
	fs.mkdirSync(path.dirname(plist), { recursive: true });
	fs.mkdirSync(path.dirname(logFile), { recursive: true });
	const bin = path.join(home, ".local", "bin", "voice");
	// Fires every hour, and on wake when the Mac slept through one; refresh
	// --scheduled decides whether the week's refresh is due. PATH is the current
	// shell's, so bun, omp and gh resolve under launchd.
	fs.writeFileSync(
		plist,
		`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>${LABEL}</string>
	<key>ProgramArguments</key><array><string>${xml(bin)}</string><string>refresh</string><string>--scheduled</string></array>
	<key>StartCalendarInterval</key><dict><key>Minute</key><integer>0</integer></dict>
	<key>StandardOutPath</key><string>${xml(logFile)}</string>
	<key>StandardErrorPath</key><string>${xml(logFile)}</string>
	<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(process.env.PATH ?? "")}</string></dict>
</dict>
</plist>
`,
	);
	const lint = Bun.spawnSync(["plutil", "-lint", plist], { stdout: "pipe", stderr: "pipe" });
	if (lint.exitCode !== 0) throw new Exit(`invalid plist: ${firstLine(lint.stdout.toString() + lint.stderr.toString())}`, 1);
	const boot = Bun.spawnSync(["launchctl", "bootstrap", domain, plist], { stdout: "pipe", stderr: "pipe" });
	if (boot.exitCode !== 0) throw new Exit(`launchctl bootstrap failed: ${firstLine(boot.stderr.toString())}`, 1);
	console.log(`loaded ${LABEL}: weekly from Sunday 20:00, tried every hour until one run succeeds, log ${logFile}`);
}

export async function main(argv: string[]): Promise<number> {
	const [cmd, ...rest] = argv;
	try {
		switch (cmd) {
			case "refresh":
				await refresh(rest);
				break;
			case "show":
				show();
				break;
			case "status":
				status();
				break;
			case "note":
				note(rest);
				break;
			case "rollback":
				rollback(rest[0]);
				break;
			case "schedule":
			case "unschedule":
				schedule(cmd === "unschedule");
				break;
			default:
				throw new Exit(USAGE, 2);
		}
		return 0;
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		if (scheduled && error instanceof Postponed) {
			log(`postponed: ${reason}`);
			return 0;
		}
		console.error(scheduled ? `${localIso()} error: ${reason}` : reason);
		if (scheduled) {
			// First the notification: it must go out even when the folder cannot be written.
			notify(`voice refresh failed: ${firstLine(reason)}; see ~/Library/Logs/voice.log`, "voice");
			ensureDir(voiceDir());
			writePrivate(path.join(voiceDir(), FAILED), `${localIso()} ${firstLine(reason)}\n`);
		}
		return error instanceof Exit ? error.code : 1;
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
