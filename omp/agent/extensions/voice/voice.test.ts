import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { collect } from "./collect";
import { appendTypingLine, voiceCapture } from "./index";
import {
	checkChanges,
	checkProfile,
	classifyKeys,
	fullWake,
	isDraftFile,
	lastRefreshDue,
	looksSecret,
	ompError,
	ownGithubComment,
	ownPrompt,
	ownTyping,
	parseModelOutput,
	stripMarkup,
	type TypingRecord,
	typingStats,
} from "./lib";

const CLI = path.join(import.meta.dir, "cli.ts");
const temps: string[] = [];
function tmp(): string {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "voice-test-")));
	temps.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
	delete process.env.VOICE_DIR;
});

const mode = (file: string) => fs.statSync(file).mode & 0o777;

function historyDb(file: string, prompts: string[], cwd: (i: number) => string | null = () => null) {
	const db = new Database(file);
	db.run(`CREATE TABLE history (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		prompt TEXT NOT NULL UNIQUE,
		created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
		cwd TEXT, session_id TEXT, use_count INTEGER NOT NULL DEFAULT 1)`);
	const insert = db.prepare("INSERT INTO history (prompt, created_at, cwd) VALUES (?, ?, ?)");
	prompts.forEach((p, i) => insert.run(p, 1_700_000_000 + i, cwd(i)));
	db.close();
}

function script(file: string, body: string) {
	fs.writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
	fs.chmodSync(file, 0o755);
}

const record = (r: Partial<TypingRecord>): TypingRecord => ({
	at: 1,
	text: "x",
	typed: 0,
	pasted: 0,
	erased: 0,
	activeMs: 0,
	...r,
});

// ---------------------------------------------------------------- lib

describe("looksSecret", () => {
	test("catches tokens, keys, codes and card numbers", () => {
		expect(looksSecret("my token: abc123xyz")).toBe(true);
		expect(looksSecret(`ghp_${"a".repeat(30)}`)).toBe(true);
		expect(looksSecret("call me at 5pm about the 2fa code 123456 thing")).toBe(true);
		expect(looksSecret("4242 4242 4242 4242")).toBe(true);
		expect(looksSecret("-----BEGIN RSA PRIVATE KEY-----")).toBe(true);
		expect(looksSecret("password = hunter2")).toBe(true);
	});
	test("catches env-style names, spoken passwords, URLs with credentials and short vendor tokens", () => {
		for (const text of [
			"DB_PASSWORD=hunter2",
			"export GITHUB_TOKEN=abc123",
			"client_secret: abc123",
			"OPENAI_API_KEY=abcd1234",
			"POSTGRES_PASSWORD: x",
			"the wifi password is hunter2",
			"my db password is hunter2",
			// Fakes built at runtime so the public mirror's secret scanners do not flag them.
			`connect to postgres://app:${"hunter2"}@db:5432/prod`,
			`curl -u admin:${"hunter2"} https://example.org`,
			`glpat-${"a".repeat(20)}`,
			`hf_${"a".repeat(34)}`,
			"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.abc",
		]) {
			expect([text, looksSecret(text)]).toEqual([text, true]);
		}
	});
	test("lets ordinary writing through", () => {
		for (const text of [
			"the fix is a one-word change on that line",
			"ship it & tell me -- 3 tests, 2 files",
			"the token is expired, refresh it",
			"see https://example.org/docs for the setup",
			"use the -u flag",
		]) {
			expect([text, looksSecret(text)]).toEqual([text, false]);
		}
	});
});

describe("ownPrompt", () => {
	test("keeps short typed prompts", () => {
		expect(ownPrompt("continue")).toBe(true);
		expect(ownPrompt("fix the thing & ship it")).toBe(true);
	});
	test("drops commands, pastes, code, long text and secrets", () => {
		expect(ownPrompt("/new")).toBe(false);
		expect(ownPrompt("<chrome-tab/> do it")).toBe(false);
		expect(ownPrompt("a\n".repeat(7))).toBe(false);
		expect(ownPrompt("see ```x```")).toBe(false);
		expect(ownPrompt("x".repeat(1001))).toBe(false);
		expect(ownPrompt("token: abc")).toBe(false);
		expect(ownPrompt("   ")).toBe(false);
		expect(ownPrompt("!ls -la")).toBe(false);
		expect(ownPrompt("$ print(40 + 2)")).toBe(false);
		expect(ownPrompt("$$ import os")).toBe(false);
	});
	test("a leading dollar amount is still writing", () => {
		expect(ownPrompt("$50k is plenty for this")).toBe(true);
	});
});

describe("stripMarkup and isDraftFile", () => {
	test("keeps only the prose of a post", () => {
		expect(stripMarkup("---\ntitle: T\ndraft: false\n---\nHello [world](http://x)\n\n```js\ncode\n```\n{% tag %}Bye")).toBe(
			"Hello world\n\nBye",
		);
		expect(stripMarkup("# Title\n\n> quoted\n- item\n![pic](a.png)\n<b>bold</b> end\n\n\n\nlast")).toBe(
			"Title\n\nquoted\nitem\n\nbold end\n\nlast",
		);
	});
	test("spots drafts by their front matter", () => {
		expect(isDraftFile("---\ndraft: true\n---\nx")).toBe(true);
		expect(isDraftFile("---\ndraft: false\n---\nx")).toBe(false);
		expect(isDraftFile("draft: true\nno front matter")).toBe(false);
		for (const line of ['draft: "true"', "draft: True", "draft: true # wip", "draft: yes"]) {
			expect([line, isDraftFile(`---\ntitle: T\n${line}\n---\nx`)]).toEqual([line, true]);
		}
	});
});

describe("ownGithubComment", () => {
	const plain = "I tried this on two machines and the second one still shows it.";
	const base = { body: plain, createdAt: "2026-01-05T10:00:00Z", owner: "someone-else" };
	test("keeps a plain comment on another owner's repo before the cutoff", () => {
		expect(ownGithubComment(base, "tester", "2026-06-01")).toBe(true);
	});
	test("drops comments on own repos, drafted text and anything after the cutoff", () => {
		expect(ownGithubComment({ ...base, owner: "Tester" }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, body: "This was drafted with Claude and it looks fine to me." }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, createdAt: "2026-06-02T00:00:00Z" }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, lastEditedAt: "2026-06-02T00:00:00Z" }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, lastEditedAt: null }, "tester", "2026-06-01")).toBe(true);
		expect(ownGithubComment({ ...base, body: `${plain} token: abc123` }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, body: "> a long quoted line from someone\n\n+1 yes" }, "tester", "2026-06-01")).toBe(false);
		expect(ownGithubComment({ ...base, body: "x ".repeat(800) }, "tester", "2026-06-01")).toBe(false);
	});
});

describe("classifyKeys", () => {
	test("counts typed, erased and pasted characters", () => {
		expect(classifyKeys("a")).toEqual({ typed: 1, pasted: 0, erased: 0 });
		expect(classifyKeys("é")).toEqual({ typed: 1, pasted: 0, erased: 0 });
		expect(classifyKeys("\x7f")).toEqual({ typed: 0, pasted: 0, erased: 1 });
		expect(classifyKeys("\x17")).toEqual({ typed: 0, pasted: 0, erased: 1 });
		expect(classifyKeys("\x1b[97u")).toEqual({ typed: 1, pasted: 0, erased: 0 });
		expect(classifyKeys("\x1b[65;2u")).toEqual({ typed: 1, pasted: 0, erased: 0 });
		expect(classifyKeys("\x1b[127u")).toEqual({ typed: 0, pasted: 0, erased: 1 });
		expect(classifyKeys("\x1b[119;5u")).toEqual({ typed: 0, pasted: 0, erased: 1 });
		expect(classifyKeys("\x1b[97:65;2u")).toEqual({ typed: 1, pasted: 0, erased: 0 });
		expect(classifyKeys("\x1b[200~hello\x1b[201~")).toEqual({ typed: 0, pasted: 5, erased: 0 });
	});
	test("ignores Enter, arrows and other escapes", () => {
		for (const key of ["\r", "\x1b[A", "\x1b", "\x1b[13u", "\x03", "\x1b[57414u", "\x1b[99;5u"]) {
			expect(classifyKeys(key)).toEqual({ typed: 0, pasted: 0, erased: 0 });
		}
	});
});

describe("typingStats", () => {
	const r = record({ typed: 40, activeMs: 8000, erased: 4, text: "y".repeat(40) });
	test("summarizes speed, corrections and length", () => {
		expect(typingStats(Array(12).fill(r))).toEqual({ records: 12, charsPerSec: 5, erasedPer100: 10, medianLength: 40 });
	});
	test("needs 10 usable records", () => {
		expect(typingStats(Array(9).fill(r))).toBeUndefined();
		expect(typingStats([...Array(9).fill(r), record({ typed: 5, activeMs: 8000 })])).toBeUndefined();
	});
});

describe("ownTyping", () => {
	test("keeps typed text, drops pasted and recalled text", () => {
		expect(ownTyping(record({ text: "hello there", typed: 11 }))).toBe(true);
		expect(ownTyping(record({ text: "hello there", typed: 10, pasted: 90 }))).toBe(false);
		expect(ownTyping(record({ text: "hello there", typed: 0 }))).toBe(false);
		expect(ownTyping(record({ text: "token: abc123", typed: 13 }))).toBe(false);
	});
	test("text that arrived without keystrokes is not his typing, even when no paste was seen", () => {
		const text = `reword: ${"agent drafted words ".repeat(5).trim()}`;
		expect(ownTyping(record({ text, typed: 8, pasted: 0 }))).toBe(false);
		expect(ownTyping(record({ text, typed: text.length - 5, pasted: 0 }))).toBe(true);
	});
});

const PROFILE = [
	"# How Test writes",
	"Short and plain.",
	"## Voice",
	"- Short sentences.",
	"## Places",
	"### Chat and quick replies",
	"- Casual.",
	"## Typing",
	"Not enough typing data yet.",
	"## Never",
	"- No filler.",
].join("\n");

describe("checkProfile", () => {
	const secret = "please look at the garden fence near the blue door today";
	test("accepts a valid profile", () => {
		expect(checkProfile(PROFILE, "Test", [secret])).toEqual([]);
	});
	test("rejects a profile that copies eight words of a private sample", () => {
		const v = checkProfile(`${PROFILE}\n- Says "Look at the garden fence, near the blue door."`, "Test", [secret]);
		expect(v).toHaveLength(1);
		expect(v[0]).toContain("private sample");
	});
	test("rejects missing headings, the wrong title, URLs and code fences", () => {
		expect(checkProfile(PROFILE.replace("## Never", "## Avoid"), "Test", [])).toEqual([expect.stringContaining("## Never")]);
		expect(checkProfile(PROFILE, "Other", [])).toEqual([expect.stringContaining("# How Other writes")]);
		for (const extra of ["see https://x.test", "see HTTPS://X.test", "go to www.evil.test/run", "[t](x.test)", "mail mailto:a"]) {
			expect([extra, checkProfile(`${PROFILE}\n${extra}`, "Test", [])]).toEqual([extra, [expect.stringContaining("URL")]]);
		}
		expect(checkProfile(`${PROFILE}\n\`\`\`\nrm\n\`\`\``, "Test", [])).toEqual([expect.stringContaining("code fence")]);
		expect(checkProfile(`${PROFILE}\n~~~\nrm\n~~~`, "Test", [])).toEqual([expect.stringContaining("code fence")]);
		expect(checkProfile(`${PROFILE}\n- Writes "token: abc123" often`, "Test", [])).toEqual([expect.stringContaining("secret")]);
		expect(checkProfile(`${PROFILE}\n${"word ".repeat(1500)}`, "Test", [])).toEqual([expect.stringContaining("7000")]);
	});
});

describe("checkChanges", () => {
	test("holds the change bullets to the same rules as the profile", () => {
		const secret = "please look at the garden fence near the blue door today";
		expect(checkChanges(["first profile", "tightened wording"], [secret])).toEqual([]);
		expect(checkChanges(["added: look at the garden fence near the blue door"], [secret])).toEqual([
			expect.stringContaining("private sample"),
		]);
		expect(checkChanges(["see https://x.test"], [])).toEqual([expect.stringContaining("URL")]);
		expect(checkChanges(["his token: abc123"], [])).toEqual([expect.stringContaining("secret")]);
	});
});

describe("parseModelOutput", () => {
	test("splits the profile from the change bullets", () => {
		expect(parseModelOutput("P\n=====CHANGES=====\n- a\n- b")).toEqual({ profile: "P", changes: ["a", "b"] });
		expect(parseModelOutput("P\n=====CHANGES=====\nx\n=====CHANGES=====\n- 1\n- 2\n- 3\n- 4\n- 5\n- 6")?.changes).toEqual([
			"1",
			"2",
			"3",
			"4",
			"5",
		]);
	});
	test("rejects an answer without marker or bullets", () => {
		expect(parseModelOutput("P\n- a")).toBeUndefined();
		expect(parseModelOutput("P\n=====CHANGES=====\nnothing")).toBeUndefined();
	});
});

describe("lastRefreshDue", () => {
	test("is the latest Sunday 20:00 that has passed", () => {
		expect(lastRefreshDue(new Date(2027, 0, 3, 19, 59))).toBe(new Date(2026, 11, 27, 20).getTime());
		expect(lastRefreshDue(new Date(2027, 0, 3, 20, 0))).toBe(new Date(2027, 0, 3, 20).getTime());
		expect(lastRefreshDue(new Date(2027, 0, 6, 9, 30))).toBe(new Date(2027, 0, 3, 20).getTime());
	});
});

describe("fullWake", () => {
	test("tells a dark wake from a full one; unreadable output counts as awake", () => {
		const state = (caps: string) => `Current System Capabilities are: ${caps} \nCurrent Power State: 4\n`;
		expect(fullWake(state("CPU Graphics Audio Network"))).toBe(true);
		expect(fullWake(state("CPU Network"))).toBe(false);
		expect(fullWake(state("None"))).toBe(false);
		expect(fullWake("")).toBe(true);
	});
});

describe("ompError", () => {
	const note = "Note: plan.defaultOnStartup is ignored in print mode\nWorking...\n";
	test("skips the startup note and progress lines", () => {
		expect(ompError(`${note}Retrying (1/10): Couldn't connect\nError: fetch failed\n`)).toBe("Error: fetch failed");
		expect(ompError(`${note}Model "x" not found\n\nRun omp models to list them\n`)).toBe('Model "x" not found');
	});
	test("falls back to the last progress line, and is never long", () => {
		expect(ompError(`${note}Retrying (2/10): Couldn't connect\n`)).toBe("Retrying (2/10): Couldn't connect");
		expect(ompError("")).toBe("");
		expect(ompError("x".repeat(5000))).toHaveLength(300);
	});
});

// ---------------------------------------------------------------- collect

describe("collect", () => {
	function fixture(prompts: string[]) {
		const root = tmp();
		const db = path.join(root, "history.db");
		historyDb(db, prompts);
		const data = path.join(root, "data");
		fs.mkdirSync(data);
		const gh = path.join(root, "gh");
		script(gh, 'echo "gh: not logged in" >&2; exit 1');
		return { root, db, data, gh, opts: { gh, historyDb: db, voiceDir: data } };
	}

	test("keeps own prompts and counts what it drops", async () => {
		const f = fixture(["continue", "x".repeat(2000), "token: abc", "/new", "fix the thing & ship it"]);
		const r = await collect({ name: "Test" }, f.opts);
		expect(r.items.map(i => i.text).sort()).toEqual(["continue", "fix the thing & ship it"]);
		expect(r.dropped.prompts).toBe(3);
		expect(r.items[0].source).toBe("prompts");
		expect(r.items.every(i => i.at > 1_600_000_000_000)).toBe(true);
	});

	test("prompts from sessions in a temp dir are test runs, not his writing", async () => {
		const f = fixture([]);
		const db = path.join(f.root, "cwd.db");
		const dirs = ["/opt/projects/x", "/tmp/pg-test", "/private/var/folders/ab/T/tmp.1", null];
		historyDb(db, ["fix the header", "Plan: create hello.txt", "Make exactly ONE call", "continue"], i => dirs[i]);
		const r = await collect({ name: "Test" }, { ...f.opts, historyDb: db });
		expect(r.items.map(i => i.text).sort()).toEqual(["continue", "fix the header"]);
		expect(r.dropped.prompts).toBe(2);
	});

	test("a pasted typing record removes its history row too", async () => {
		const f = fixture(["continue", "fix the thing & ship it"]);
		fs.writeFileSync(
			path.join(f.data, "typing.jsonl"),
			[
				JSON.stringify(record({ at: 5, text: "fix the thing & ship it", typed: 10, pasted: 90 })),
				"not json",
				JSON.stringify(record({ at: 6, text: "sounds good, go", typed: 15 })),
			].join("\n"),
		);
		const r = await collect({ name: "Test" }, f.opts);
		expect(r.items.map(i => i.text).sort()).toEqual(["continue", "sounds good, go"]);
		expect(r.warnings).toContain("typing.jsonl: 1 unreadable lines");
		expect(r.typing).toHaveLength(2);
	});

	test("reads site posts, skips drafts, and warns on a missing dir", async () => {
		const f = fixture(["continue"]);
		const posts = path.join(f.root, "posts");
		fs.mkdirSync(posts);
		fs.writeFileSync(path.join(posts, "a.md"), "---\ntitle: A\n---\nA short post about walking home.");
		fs.writeFileSync(path.join(posts, "b.mdoc"), "---\ndraft: true\n---\nNot ready to share yet at all.");
		fs.writeFileSync(path.join(posts, "c.md"), "Hi.");
		fs.writeFileSync(path.join(posts, "d.txt"), "Not a post file at all here.");
		fs.writeFileSync(path.join(posts, "e.md"), `My notes for later, ${"api"}_key: ${"abc123def456"} do not share.`);
		const r = await collect({ name: "Test", site_dirs: [posts, path.join(f.root, "gone")] }, f.opts);
		const site = r.items.filter(i => i.source === "site");
		expect(site.map(i => [i.text, i.label])).toEqual([["A short post about walking home.", "a.md"]]);
		expect(r.dropped.site).toBe(3);
		expect(r.warnings).toContain(`site dir not found: ${path.join(f.root, "gone")}`);
	});

	test("reads GitHub comments page by page and keeps only his own", async () => {
		const f = fixture(["continue"]);
		const node = (body: string, owner: string, url: string, createdAt = "2026-01-05T10:00:00Z") => ({
			body,
			createdAt,
			url,
			repository: { owner: { login: owner } },
		});
		const page = (nodes: unknown[], next: string | null) =>
			JSON.stringify({ data: { user: { issueComments: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } } });
		fs.writeFileSync(
			path.join(f.root, "p1.json"),
			page(
				[
					node("I tried this on two machines and the second one still shows it.", "other", "https://example.org/1"),
					node("Agent text on my own repository, fine to merge.", "tester", "https://example.org/2"),
				],
				"c1",
			),
		);
		fs.writeFileSync(
			path.join(f.root, "p2.json"),
			page(
				[
					node("> quoted words\nThanks, that works & is simpler.", "other", "https://example.org/3"),
					node("Later text that went out under my name.", "other", "https://example.org/4", "2026-07-01T00:00:00Z"),
				],
				null,
			),
		);
		script(f.gh, `printf '%s\\n' "$@" >>"${f.root}/gh.args"; if [[ " $* " == *" cursor=c1 "* ]]; then cat "${f.root}/p2.json"; else cat "${f.root}/p1.json"; fi`);
		const r = await collect({ name: "Test", github_login: "tester", github_until: "2026-06-01" }, f.opts);
		const gh = r.items.filter(i => i.source === "github");
		expect(gh.map(i => [i.text, i.label])).toEqual([
			["I tried this on two machines and the second one still shows it.", "https://example.org/1"],
			["Thanks, that works & is simpler.", "https://example.org/3"],
		]);
		expect(r.dropped.github).toBe(2);
		expect(fs.readFileSync(path.join(f.root, "gh.args"), "utf8")).toContain("login=tester");
	});

	test("drops GitHub comments from private repositories and those last edited by someone else", async () => {
		const f = fixture(["continue"]);
		const node = (body: string, more: object, isPrivate = false) => ({
			body,
			createdAt: "2026-01-05T10:00:00Z",
			lastEditedAt: null,
			editor: null,
			url: `https://example.org/${body}`,
			repository: { isPrivate, owner: { login: "other" } },
			...more,
		});
		const edited = { lastEditedAt: "2026-01-06T10:00:00Z" };
		const nodes = [
			node("never edited at all", {}),
			node("edited by himself later", { ...edited, editor: { login: "Tester" } }),
			node("edited by a maintainer", { ...edited, editor: { login: "other" } }),
			node("edited by a deleted account", edited),
			node("from a private repository", {}, true),
		];
		const page = JSON.stringify({ data: { user: { issueComments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } });
		fs.writeFileSync(path.join(f.root, "page.json"), page);
		script(f.gh, `printf '%s\\n' "$@" >>"${f.root}/gh.args"; cat "${f.root}/page.json"`);
		const r = await collect({ name: "Test", github_login: "tester", github_until: "2026-06-01" }, f.opts);
		expect(r.items.filter(i => i.source === "github").map(i => i.text)).toEqual(["never edited at all", "edited by himself later"]);
		expect(r.dropped.github).toBe(3);
		expect(fs.readFileSync(path.join(f.root, "gh.args"), "utf8")).toMatch(/editor\{login\}.*repository\{isPrivate /);
	});

	test("reads at most 5 pages of GitHub comments", async () => {
		const f = fixture(["continue"]);
		const page = JSON.stringify({
			data: { user: { issueComments: { pageInfo: { hasNextPage: true, endCursor: "next" }, nodes: [] } } },
		});
		fs.writeFileSync(path.join(f.root, "page.json"), page);
		script(f.gh, `echo call >>"${f.root}/calls"; cat "${f.root}/page.json"`);
		await collect({ name: "Test", github_login: "tester", github_until: "2026-06-01" }, f.opts);
		expect(fs.readFileSync(path.join(f.root, "calls"), "utf8").trim().split("\n")).toHaveLength(5);
	});

	test("a failing gh only skips GitHub", async () => {
		const f = fixture(["continue", "fix the thing & ship it"]);
		const r = await collect({ name: "Test", github_login: "tester", github_until: "2026-06-01" }, f.opts);
		expect(r.warnings).toContain("github skipped: gh: not logged in");
		expect(r.items).toHaveLength(2);
	});

	test("a missing history db is a warning", async () => {
		const f = fixture([]);
		const r = await collect({ name: "Test" }, { ...f.opts, historyDb: path.join(f.root, "none.db") });
		expect(r.warnings).toContain("omp history not found");
		expect(r.items).toEqual([]);
	});
});

// ---------------------------------------------------------------- cli

const PROMPTS = Array.from({ length: 20 }, (_, i) => `prompt number ${i} about the garden fence and the blue door`);
const ANSWER = `${PROFILE}\n=====CHANGES=====\n- first profile\n`;

function cli(options: { prompts?: string[] } = {}) {
	const root = tmp();
	const data = path.join(root, "data");
	const bin = path.join(root, "bin");
	const stub = path.join(root, "stub");
	const home = path.join(root, "home");
	for (const d of [data, bin, stub, home]) fs.mkdirSync(d);
	const db = path.join(root, "history.db");
	historyDb(db, options.prompts ?? PROMPTS);
	fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ name: "Test" }));
	// The model stub records each call's argv and prompt, then prints answer-<n> or answer.
	script(
		path.join(bin, "omp"),
		`n=$(( $(cat "${stub}/calls" 2>/dev/null || echo 0) + 1 )); echo $n >"${stub}/calls"
printf '%s\\n' "$@" >"${stub}/argv-$n"
pwd >"${stub}/cwd-$n"; ls -A >"${stub}/cwdls-$n"
for a in "$@"; do case $a in @*) cp "\${a#@}" "${stub}/prompt-$n" ;; esac; done
if [[ -f "${stub}/slow" ]]; then exec sleep 5; fi
if [[ -f "${stub}/freeze" ]]; then
	kill -STOP $PPID; (sleep 2; kill -CONT $PPID) >/dev/null 2>&1 &
	case $(cat "${stub}/freeze") in hang) exec sleep 7 ;; fail) exit 1 ;; esac
fi
if [[ -f "${stub}/fail" ]]; then
	printf '%s\\n' "Note: plan.defaultOnStartup is ignored in print mode" "Working..." "model exploded" "more detail" >&2
	exit 1
fi
if [[ -f "${stub}/answer-$n" ]]; then cat "${stub}/answer-$n"; else cat "${stub}/answer"; fi`,
	);
	fs.writeFileSync(path.join(stub, "answer"), ANSWER);
	for (const tool of ["launchctl", "plutil", "osascript"]) {
		script(path.join(bin, tool), `printf '%s\\0' "$@" >>"${stub}/${tool}.args"; exit \${STUB_${tool.toUpperCase()}_EXIT:-0}`);
	}
	// The Mac is fully awake unless the file dark exists; the network is down for the first <offline> probes.
	script(
		path.join(bin, "pmset"),
		`caps="CPU Graphics Audio Network"; [[ -f "${stub}/dark" ]] && caps="CPU Network"
printf 'Current System Capabilities are: %s \\nCurrent Power State: 4\\n' "$caps"`,
	);
	script(
		path.join(bin, "nc"),
		`n=$(( $(cat "${stub}/probes" 2>/dev/null || echo 0) + 1 )); echo $n >"${stub}/probes"
[[ $n -gt $(cat "${stub}/offline" 2>/dev/null || echo 0) ]]`,
	);
	const run = (args: string[], env: Record<string, string | undefined> = {}) => {
		const merged: Record<string, string | undefined> = {
			...process.env,
			PATH: `${bin}:${process.env.PATH}`,
			HOME: home,
			VOICE_DIR: data,
			VOICE_HISTORY_DB: db,
			VOICE_OMP_BIN: path.join(bin, "omp"),
			VOICE_NOTIFY: "0",
			...env,
		};
		for (const [k, v] of Object.entries(merged)) if (v === undefined) delete merged[k];
		const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: merged as Record<string, string> });
		return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
	};
	const calls = () => Number(fs.existsSync(path.join(stub, "calls")) ? fs.readFileSync(path.join(stub, "calls"), "utf8") : 0);
	const file = (name: string) => path.join(data, name);
	const read = (name: string) => fs.readFileSync(file(name), "utf8");
	const versions = () => (fs.existsSync(file("versions")) ? fs.readdirSync(file("versions")).sort() : []);
	const argsOf = (tool: string) => fs.readFileSync(path.join(stub, `${tool}.args`), "utf8").split("\0").slice(0, -1);
	return { root, data, stub, home, run, calls, file, read, versions, argsOf };
}

describe("voice refresh", () => {
	test("writes the first profile, its state and a change entry", () => {
		const c = cli();
		const r = c.run(["refresh"]);
		expect(r.stderr).toBe("");
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("profile updated");
		expect(r.stdout).toContain("- first profile");
		expect(c.read("profile.md")).toBe(PROFILE);
		expect(JSON.parse(c.read("state.json")).lastRefreshAt).toBeGreaterThan(0);
		expect(c.read("changes.log")).toContain("- first profile");
		const argv = fs.readFileSync(path.join(c.stub, "argv-1"), "utf8").split("\n");
		for (const flag of ["--no-tools", "--no-session", "--no-context-files", "--no-skills", "--no-rules"]) expect(argv).toContain(flag);
		expect(argv[argv.indexOf("--model") + 1]).toBe("anthropic/claude-opus-5-6");
		const prompt = fs.readFileSync(path.join(c.stub, "prompt-1"), "utf8");
		expect(prompt).toContain("You maintain a writing-style profile for Test.");
		expect(prompt).toContain("prompt number 19 about the garden fence");
		expect(prompt).not.toContain("{{");
		expect(prompt).toContain("## Seed profile (first run only)\n(none)");
		// The model runs in an empty folder inside the private dir, removed afterwards.
		expect(fs.readFileSync(path.join(c.stub, "cwd-1"), "utf8").trim()).toStartWith(path.join(c.data, ".work-"));
		expect(fs.readFileSync(path.join(c.stub, "cwdls-1"), "utf8")).toBe("");
		expect(fs.readdirSync(c.data).filter(f => f.startsWith(".work-"))).toEqual([]);
	});

	test("a seed is used for the first profile only", () => {
		const c = cli();
		expect(c.run(["refresh", "--seed", path.join(c.root, "missing.md")]).code).toBe(2);
		const seed = path.join(c.root, "seed.md");
		fs.writeFileSync(seed, "Seed: writes short lines.");
		c.run(["refresh", "--seed", seed]);
		expect(fs.readFileSync(path.join(c.stub, "prompt-1"), "utf8")).toContain("## Seed profile (first run only)\nSeed: writes short lines.");
		c.run(["refresh", "--force", "--seed", seed]);
		expect(fs.readFileSync(path.join(c.stub, "prompt-2"), "utf8")).toContain("## Seed profile (first run only)\n(none)");
	});

	test("sends at most 70,000 characters of prompts, newest first", () => {
		const prompts = Array.from({ length: 80 }, (_, i) => `sample ${String(i).padStart(2, "0")} ${"word ".repeat(196)}`.trim());
		const c = cli({ prompts });
		expect(c.run(["refresh"]).code).toBe(0);
		const prompt = fs.readFileSync(path.join(c.stub, "prompt-1"), "utf8");
		const sent = prompts.filter(p => prompt.includes(p));
		expect(sent.reduce((n, p) => n + p.length, 0)).toBeLessThanOrEqual(70_000);
		expect(sent.length).toBeGreaterThan(60);
		expect(prompt).toContain(prompts[79]);
		expect(prompt).not.toContain(prompts[0]);
	});

	test("sample text cannot make omp read a file", () => {
		const c = cli({ prompts: [...PROMPTS.slice(1), "please check @~/.ssh/id_test and (@/etc/hosts) for me"] });
		c.run(["refresh"]);
		const prompt = fs.readFileSync(path.join(c.stub, "prompt-1"), "utf8");
		expect(prompt).toContain("\u2060@~/.ssh/id_test");
		expect(prompt).not.toMatch(/(^|[\s([{<"'`])@/m);
	});

	test("a word joiner the model copies from a sample is removed", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "answer"), ANSWER.replace("- Casual.", '- Greets by handle: "Hi \u2060@someone ,".'));
		expect(c.run(["refresh"]).code).toBe(0);
		expect(c.read("profile.md")).toContain('"Hi @someone ,"');
		expect(c.read("profile.md")).not.toContain("\u2060");
	});

	test("makes no model call when nothing is new, unless forced", () => {
		const c = cli();
		c.run(["refresh"]);
		const first = JSON.parse(c.read("state.json"));
		const r = c.run(["refresh"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("nothing new since");
		expect(c.calls()).toBe(1);
		// The doctor reads this check time: a quiet week is not a stalled refresh.
		const checked = JSON.parse(c.read("state.json"));
		expect(checked.lastCheckAt).toBeGreaterThan(first.lastCheckAt);
		expect(checked.lastRefreshAt).toBe(first.lastRefreshAt);
		fs.writeFileSync(path.join(c.stub, "answer-2"), ANSWER.replace("Short and plain.", "Short, plain."));
		const forced = c.run(["refresh", "--force"]);
		expect(forced.code).toBe(0);
		expect(c.calls()).toBe(2);
		expect(c.versions()).toHaveLength(1);
		expect(fs.readFileSync(path.join(c.data, "versions", c.versions()[0]), "utf8")).toBe(PROFILE);
		expect(c.read("profile.md")).toContain("Short, plain.");
	});

	test("a new note is reason enough to refresh", () => {
		const c = cli();
		c.run(["refresh"]);
		c.run(["note", "fewer dashes"]);
		const after = new Date(JSON.parse(c.read("state.json")).lastRefreshAt + 1);
		fs.utimesSync(c.file("feedback.md"), after, after);
		expect(c.run(["refresh"]).stdout).toContain("profile updated");
		expect(c.calls()).toBe(2);
		expect(c.run(["refresh"]).stdout).toContain("nothing new since");
	});

	test("rejects change bullets that copy a private prompt", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "answer"), `${PROFILE}\n=====CHANGES=====\n- prompt number 3 about the garden fence and the blue door\n`);
		const r = c.run(["refresh"]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("profile rejected: the change list copies 8 words");
		expect(r.stderr).not.toContain("garden");
		expect(r.stdout).not.toContain("garden");
	});

	test("rejects a profile that copies a private prompt, after one retry", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "answer"), ANSWER.replace("- No filler.", "- No filler, prompt number 3 about the garden fence and."));
		const r = c.run(["refresh"]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("profile rejected");
		expect(r.stderr).not.toContain("garden");
		expect(fs.existsSync(c.file("profile.md"))).toBe(false);
		const rejected = fs.readdirSync(c.data).filter(f => /^rejected-.*\.md$/.test(f));
		expect(rejected).toHaveLength(1);
		expect(mode(c.file(rejected[0]))).toBe(0o600);
		expect(c.calls()).toBe(2);
		expect(fs.readFileSync(path.join(c.stub, "prompt-2"), "utf8")).toContain("## Your last answer was rejected");
	});

	test("keeps the profile when the model call fails", () => {
		const c = cli();
		c.run(["refresh"]);
		fs.writeFileSync(path.join(c.stub, "fail"), "");
		const r = c.run(["refresh", "--force"]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("model exploded");
		expect(r.stderr).not.toContain("more detail");
		expect(r.stderr).not.toContain("Note:");
		expect(c.read("profile.md")).toBe(PROFILE);
	});

	test("gives up on a model call that runs too long", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "slow"), "");
		const started = Date.now();
		const r = c.run(["refresh"], { VOICE_MODEL_TIMEOUT_MS: "300" });
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("model call timed out after 0.3 s");
		expect(Date.now() - started).toBeLessThan(4000);
		expect(fs.existsSync(c.file("profile.md"))).toBe(false);
	});

	test("sweeps the samples a killed run left behind", () => {
		const c = cli();
		fs.mkdirSync(c.file(".work-1"));
		fs.writeFileSync(c.file(".work-1/prompt.md"), "private samples");
		c.run(["refresh"]);
		expect(fs.existsSync(c.file(".work-1"))).toBe(false);
	});

	test("survives a damaged state file", () => {
		const c = cli();
		c.run(["refresh"]);
		fs.writeFileSync(c.file("state.json"), "{");
		expect(c.run(["status"]).code).toBe(0);
		expect(c.run(["refresh"]).code).toBe(0);
		expect(JSON.parse(c.read("state.json")).lastRefreshAt).toBeGreaterThan(0);
	});

	test("--dry-run reports counts and writes nothing", () => {
		const c = cli();
		const r = c.run(["refresh", "--dry-run"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("prompts 20 (dropped 0), site 0 (dropped 0), github 0 (dropped 0), new since last refresh 20");
		expect(r.stdout).toContain("typing: not enough data");
		expect(c.calls()).toBe(0);
		expect(fs.readdirSync(c.data)).toEqual(["config.json"]);
	});

	test("needs 20 samples", () => {
		const c = cli({ prompts: PROMPTS.slice(0, 19) });
		const r = c.run(["refresh"]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("only 19 usable writing samples; need 20");
		expect(c.calls()).toBe(0);
	});

	test("a missing config explains itself", () => {
		const c = cli();
		fs.rmSync(c.file("config.json"));
		const r = c.run(["refresh"]);
		expect(r.code).toBe(2);
		expect(r.stderr).toContain(c.file("config.json"));
		expect(r.stderr).toContain('"github_until": "2026-01-01"');
	});

	test("GitHub learning needs a cutoff date", () => {
		const c = cli();
		fs.writeFileSync(c.file("config.json"), JSON.stringify({ name: "Test", github_login: "tester" }));
		const r = c.run(["refresh"]);
		expect(r.code).toBe(2);
		expect(r.stderr).toContain("must not be learned from");
	});

	test("a running refresh blocks a second one; a stale lock does not", () => {
		const c = cli();
		fs.mkdirSync(c.file(".lock"));
		fs.writeFileSync(c.file(".lock/pid"), String(process.pid));
		expect(c.run(["refresh"]).stderr).toContain("another refresh is running");
		fs.writeFileSync(c.file(".lock/pid"), "999999");
		expect(c.run(["refresh"]).code).toBe(0);
		expect(fs.existsSync(c.file(".lock"))).toBe(false);
	});

	test("a lock without a pid clears once it is an hour old", () => {
		const c = cli();
		fs.mkdirSync(c.file(".lock"));
		expect(c.run(["refresh"]).stderr).toContain("another refresh is running");
		const old = new Date(Date.now() - 2 * 60 * 60_000);
		fs.utimesSync(c.file(".lock"), old, old);
		expect(c.run(["refresh"]).code).toBe(0);
	});

	test("keeps its files private", () => {
		const c = cli();
		c.run(["refresh"]);
		c.run(["refresh", "--force"]);
		expect(mode(c.data)).toBe(0o700);
		expect(mode(c.file("versions"))).toBe(0o700);
		expect(mode(path.join(c.data, "versions", c.versions()[0]))).toBe(0o600);
		for (const f of ["profile.md", "state.json", "changes.log"]) expect(mode(c.file(f))).toBe(0o600);
		c.run(["note", "shorter"]);
		expect(mode(c.file("feedback.md"))).toBe(0o600);
	});

	test("--scheduled passes model text to the notification as data", () => {
		const c = cli();
		const bullet = `x" & do shell script "touch PWNED" & "${" and more words".repeat(10)}`;
		fs.writeFileSync(path.join(c.stub, "answer"), `${PROFILE}\n=====CHANGES=====\n- ${bullet}\n`);
		const r = c.run(["refresh", "--scheduled"], { VOICE_NOTIFY: undefined });
		expect(r.code).toBe(0);
		expect(r.stdout).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{4} /);
		const args = c.argsOf("osascript");
		const sep = args.indexOf("--");
		expect(args.slice(sep + 1)).toEqual([bullet.slice(0, 120), "voice: profile updated"]);
		expect(args.slice(0, sep).join(" ")).not.toContain("PWNED");
		expect(fs.existsSync(path.join(c.root, "PWNED"))).toBe(false);
	});

	test("--scheduled reports a failure", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "fail"), "");
		const r = c.run(["refresh", "--scheduled"], { VOICE_NOTIFY: undefined });
		expect(r.code).toBe(1);
		const args = c.argsOf("osascript");
		expect(args.slice(args.indexOf("--") + 1)).toEqual([
			"voice refresh failed: model call failed: model exploded; see ~/Library/Logs/voice.log",
			"voice",
		]);
	});

	test("--scheduled does nothing until the week's refresh is due", () => {
		const c = cli();
		fs.writeFileSync(c.file("state.json"), JSON.stringify({ lastCheckAt: Date.now() }));
		expect(c.run(["refresh", "--scheduled"])).toEqual({ code: 0, stdout: "", stderr: "" });
		expect(c.calls()).toBe(0);
	});

	test("--scheduled postpones in a dark wake", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "dark"), "");
		const r = c.run(["refresh", "--scheduled"], { VOICE_NOTIFY: undefined });
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("postponed: the Mac is not fully awake");
		expect(c.calls()).toBe(0);
		expect(fs.existsSync(path.join(c.stub, "osascript.args"))).toBe(false);
		expect(fs.existsSync(c.file("last-failure"))).toBe(false);
	});

	test("--scheduled waits for the network", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "offline"), "1");
		expect(c.run(["refresh", "--scheduled"], { VOICE_ONLINE_WAIT_MS: "4000" }).code).toBe(0);
		expect(c.read("profile.md")).toBe(PROFILE);
		expect(fs.readFileSync(path.join(c.stub, "probes"), "utf8").trim()).toBe("2");
	});

	test("--scheduled postpones when the network stays away", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "offline"), "999");
		const r = c.run(["refresh", "--scheduled"], { VOICE_ONLINE_WAIT_MS: "1" });
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("postponed: no network");
		expect(c.calls()).toBe(0);
		expect(fs.existsSync(c.file("last-failure"))).toBe(false);
	});

	test("a model call cut by sleep is postponed, not failed", () => {
		const c = cli();
		fs.writeFileSync(path.join(c.stub, "freeze"), "hang");
		const env = { VOICE_SLEEP_GAP_MS: "300", VOICE_NOTIFY: undefined };
		const r = c.run(["refresh", "--scheduled"], env);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("postponed: the Mac slept during the model call");
		expect(fs.existsSync(path.join(c.stub, "osascript.args"))).toBe(false);
		expect(fs.existsSync(c.file("state.json"))).toBe(false);
		expect(fs.existsSync(c.file("last-failure"))).toBe(false);
		const manual = c.run(["refresh"], env);
		expect(manual.code).toBe(1);
		expect(manual.stderr).toContain("the Mac slept during the model call");
	}, 15_000);

	test("omp giving up on its own after a sleep is postponed; an answer that arrived is used", () => {
		const c = cli();
		const env = { VOICE_SLEEP_GAP_MS: "300" };
		fs.writeFileSync(path.join(c.stub, "freeze"), "fail");
		const r = c.run(["refresh", "--scheduled"], env);
		expect(r.stdout).toContain("postponed: the Mac slept during the model call");
		expect(fs.existsSync(c.file("last-failure"))).toBe(false);
		fs.writeFileSync(path.join(c.stub, "freeze"), "answer");
		expect(c.run(["refresh", "--scheduled"], env).code).toBe(0);
		expect(c.read("profile.md")).toBe(PROFILE);
	}, 15_000);

	test("--scheduled refreshes again once last week's check is behind the due time", () => {
		const c = cli();
		fs.writeFileSync(c.file("state.json"), JSON.stringify({ lastCheckAt: Date.now() - 8 * 24 * 60 * 60_000 }));
		expect(c.run(["refresh", "--scheduled"]).code).toBe(0);
		expect(c.calls()).toBe(1);
		expect(c.read("profile.md")).toBe(PROFILE);
	});

	test("--scheduled postpones while another refresh runs", () => {
		const c = cli();
		fs.mkdirSync(c.file(".lock"));
		fs.writeFileSync(c.file(".lock/pid"), String(process.pid));
		const r = c.run(["refresh", "--scheduled"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("postponed: another refresh is running");
	});

	test("a failed scheduled run is tried again a day later", () => {
		const c = cli();
		const fail = path.join(c.stub, "fail");
		fs.writeFileSync(fail, "");
		expect(c.run(["refresh", "--scheduled"]).code).toBe(1);
		expect(mode(c.file("last-failure"))).toBe(0o600);
		fs.rmSync(fail);
		const calls = c.calls();
		expect(c.run(["refresh", "--scheduled"]).code).toBe(0);
		expect(c.calls()).toBe(calls);
		const yesterday = new Date(Date.now() - 24 * 60 * 60_000);
		fs.utimesSync(c.file("last-failure"), yesterday, yesterday);
		expect(c.run(["refresh", "--scheduled"]).code).toBe(0);
		expect(c.read("profile.md")).toBe(PROFILE);
		expect(fs.existsSync(c.file("last-failure"))).toBe(false);
	});
});

describe("voice show, note, rollback, status", () => {
	test("show needs a profile", () => {
		const c = cli();
		const r = c.run(["show"]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("no profile yet: run voice refresh");
		c.run(["refresh"]);
		expect(c.run(["show"]).stdout).toBe(`${PROFILE}\n`);
	});

	test("note appends a dated correction", () => {
		const c = cli();
		expect(c.run(["note"]).code).toBe(2);
		const r = c.run(["note", "fewer", "dashes"]);
		expect(r.stdout).toContain("noted; used from the next refresh");
		expect(c.read("feedback.md")).toMatch(/^- \d{4}-\d\d-\d\d: fewer dashes\n$/);
		c.run(["refresh"]);
		expect(fs.readFileSync(path.join(c.stub, "prompt-1"), "utf8")).toContain("fewer dashes");
	});

	test("rollback restores the previous profile and is itself undoable", () => {
		const c = cli();
		c.run(["refresh"]);
		fs.writeFileSync(path.join(c.stub, "answer-2"), ANSWER.replace("Short and plain.", "Second version."));
		c.run(["refresh", "--force"]);
		const [first] = c.versions();
		expect(c.versions()).toHaveLength(1);
		const r = c.run(["rollback"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain(`restored ${first}`);
		expect(c.read("profile.md")).toBe(PROFILE);
		expect(c.versions()).toHaveLength(2);
		expect(c.read("changes.log")).toContain(`rolled back to ${first}`);
		// Rolling back again restores the profile just replaced.
		expect(c.run(["rollback"]).code).toBe(0);
		expect(c.read("profile.md")).toContain("Second version.");
		expect(c.run(["rollback", "nope.md"]).stderr).toContain("no such version: nope.md");
		expect(c.run(["rollback", "nope.md"]).code).toBe(1);
	});

	test("status lists the profile, versions, samples, typing log and schedule", () => {
		const c = cli();
		const before = c.run(["status"], { STUB_LAUNCHCTL_EXIT: "1" });
		expect(before.stdout).toContain("profile: none yet");
		expect(before.stdout).not.toContain("samples at last refresh");
		c.run(["refresh"]);
		fs.writeFileSync(c.file("typing.jsonl"), `${JSON.stringify(record({ text: "hi", typed: 2 }))}\n`);
		const r = c.run(["status"]);
		expect(r.stdout).toMatch(/^profile: .*profile\.md \(updated \d{4}-\d\d-\d\d \d\d:\d\d, \d+\.\d KB\)$/m);
		expect(r.stdout).toContain("versions: 0");
		expect(r.stdout).toContain("samples at last refresh: prompts 20, site 0, github 0");
		expect(r.stdout).toContain("typing log: 1 records");
		expect(r.stdout).toContain("schedule: loaded");
		expect(before.stdout).toContain("schedule: not loaded");
	});

	test("unknown commands print usage", () => {
		const c = cli();
		expect(c.run([]).code).toBe(2);
		expect(c.run(["dance"]).stderr).toContain("usage: voice");
	});
});

describe("voice schedule", () => {
	test("loads an hourly job for the weekly refresh and removes it again", () => {
		const c = cli();
		const r = c.run(["schedule"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("weekly from Sunday 20:00");
		const plist = path.join(c.home, "Library/LaunchAgents/com.itsvedantkumar.voice-refresh.plist");
		const xml = fs.readFileSync(plist, "utf8");
		expect(xml).toContain("<key>StartCalendarInterval</key><dict><key>Minute</key><integer>0</integer></dict>");
		expect(xml).not.toContain("Weekday");
		expect(xml).toContain(`<string>${path.join(c.home, ".local/bin/voice")}</string><string>refresh</string><string>--scheduled</string>`);
		expect(xml).toContain(path.join(c.home, "Library/Logs/voice.log"));
		expect(xml).toContain("<key>PATH</key>");
		const launchctl = c.argsOf("launchctl");
		expect(launchctl).toContain("bootstrap");
		expect(c.argsOf("plutil")).toEqual(["-lint", plist]);
		const off = c.run(["unschedule"]);
		expect(off.stdout).toContain("removed com.itsvedantkumar.voice-refresh");
		expect(fs.existsSync(plist)).toBe(false);
	});
});

// ---------------------------------------------------------------- capture

type Handler = (event: unknown, ctx: unknown) => unknown;

function capture(options: { session?: "main" | "headless"; failAppend?: boolean } = {}) {
	const handlers = new Map<string, Handler[]>();
	const pi = { on: (name: string, fn: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), fn]) };
	let clock = 0;
	const lines: string[] = [];
	const warnings: string[] = [];
	let appends = 0;
	// Like omp: each registration has an active flag; unsubscribing deactivates and removes it.
	type Entry = { fn: (data: string) => unknown; active: boolean };
	const listeners = new Set<Entry>();
	const ctx = {
		sessionModes: options.session === "headless" ? undefined : {},
		ui: {
			notify: (message: string) => warnings.push(message),
			onTerminalInput: (fn: (data: string) => unknown) => {
				const entry = { fn, active: true };
				listeners.add(entry);
				return () => {
					entry.active = false;
					listeners.delete(entry);
				};
			},
		},
	};
	voiceCapture(pi as never, {
		now: () => clock,
		append: line => {
			appends++;
			if (options.failAppend) throw new Error("disk full");
			lines.push(line);
		},
	});
	const emit = (name: string, event: unknown = {}) => {
		for (const handler of handlers.get(name) ?? []) handler(event, ctx);
	};
	const results: unknown[] = [];
	const type = (...chunks: string[]) => {
		for (const chunk of chunks) {
			clock += 200;
			for (const e of listeners) if (e.active) results.push(e.fn(chunk));
		}
	};
	const pause = (ms: number) => {
		clock += ms;
	};
	const submit = (text: string, source = "interactive") => emit("input", { type: "input", text, source });
	// omp's /new and /resume: set the listeners aside, emit, then drop them, or restore them when the switch fails.
	const switchSession = (reason: "new" | "resume" | "fork", fails = false) => {
		if (reason === "fork") return emit("session_switch", { type: "session_switch", reason });
		const parked = new Set(listeners);
		for (const e of parked) e.active = false;
		emit("session_switch", { type: "session_switch", reason });
		for (const e of [...listeners]) {
			if (fails ? !parked.has(e) : parked.has(e)) listeners.delete(e);
			else e.active = true;
		}
	};
	const active = () => [...listeners].filter(e => e.active).length;
	return {
		emit,
		type,
		pause,
		submit,
		switchSession,
		active,
		lines,
		warnings,
		results,
		appends: () => appends,
		parsed: () => lines.map(l => JSON.parse(l)),
	};
}

describe("capture", () => {
	test("logs typing counts with the submitted text", () => {
		const h = capture();
		h.emit("session_start");
		h.type("h", "i", "\x7f", "y");
		h.submit("hy");
		expect(h.parsed()).toEqual([{ at: 800, text: "hy", typed: 3, pasted: 0, erased: 1, activeMs: 600 }]);
		expect(h.lines[0]).not.toContain("\\u007f");
		expect(h.results.every(r => r === undefined)).toBe(true);
	});

	test("counts a paste and resets after each submission", () => {
		const h = capture();
		h.emit("session_start");
		h.type("\x1b[200~hello world\x1b[201~", "a");
		h.submit("hello worlda");
		h.pause(60_000);
		h.type("o", "k");
		h.submit("ok");
		expect(h.parsed().map(r => [r.typed, r.pasted, r.erased, r.activeMs])).toEqual([
			[1, 11, 0, 200],
			[2, 0, 0, 200],
		]);
	});

	test("pauses of 3 seconds or more are not typing time", () => {
		const h = capture();
		h.emit("session_start");
		h.type("a", "b");
		h.pause(5000);
		h.type("c");
		h.pause(2000);
		h.type("d");
		h.submit("abcd");
		expect(h.parsed()[0].activeMs).toBe(200 + 2200);
	});

	test("never logs secrets, commands or non-interactive input", () => {
		const h = capture();
		h.emit("session_start");
		h.type("a");
		h.submit("token: abc123");
		h.submit("/new");
		h.submit("!cat ~/.netrc");
		h.submit("$ print(40 + 2)");
		h.submit("hello from a script", "rpc");
		h.submit("   ");
		expect(h.lines).toEqual([]);
	});

	test("does nothing outside the interactive main session", () => {
		const h = capture({ session: "headless" });
		h.emit("session_start");
		expect(h.active()).toBe(0);
		h.submit("hello");
		expect(h.appends()).toBe(0);
	});

	test("keeps counting across /new, /resume and forks", () => {
		const h = capture();
		h.emit("session_start");
		h.switchSession("new");
		h.switchSession("resume");
		h.switchSession("fork");
		expect(h.active()).toBe(1);
		h.type("o", "k");
		h.submit("ok");
		expect(h.parsed()[0].typed).toBe(2);
	});

	test("keeps counting after a /resume that fails", () => {
		const h = capture();
		h.emit("session_start");
		h.switchSession("resume", true);
		expect(h.active()).toBe(1);
		h.type("o", "k");
		h.submit("ok");
		expect(h.parsed()[0].typed).toBe(2);
	});

	test("a failing write warns once and turns capture off", () => {
		const h = capture({ failAppend: true });
		h.emit("session_start");
		h.type("a");
		h.submit("first");
		h.submit("second");
		expect(h.warnings).toEqual(["voice: could not write the typing log (disk full); capture is off for this session"]);
		expect(h.appends()).toBe(1);
	});

	test("the typing log is private", () => {
		const dir = path.join(tmp(), "voice");
		process.env.VOICE_DIR = dir;
		appendTypingLine('{"text":"a"}');
		appendTypingLine('{"text":"b"}');
		expect(fs.readFileSync(path.join(dir, "typing.jsonl"), "utf8")).toBe('{"text":"a"}\n{"text":"b"}\n');
		expect(mode(dir)).toBe(0o700);
		expect(mode(path.join(dir, "typing.jsonl"))).toBe(0o600);
	});
});
