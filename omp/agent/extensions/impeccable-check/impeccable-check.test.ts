import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { impeccableCheck } from "./index";

type Handler = (event: unknown, ctx: unknown) => unknown;
type Content = { type: string; text: string }[];

const REAL_SKILL = path.join(import.meta.dir, "../../skills/impeccable");
const FINDING = JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "FAKE finding" } });
const STOP_FINDING = JSON.stringify({ decision: "block", reason: "FAKE deep finding" });
/** Records every event it is sent, then answers like the engine does. */
const FAKE = `#!/bin/sh
event=$(cat)
echo "$event" >> "\${IMPECCABLE_HOOK_SESSION_DIR%/*}/calls"
case "$event" in
	*'"hook_event_name":"Stop"'*) echo '${STOP_FINDING}' ;;
	*) echo '${FINDING}' ;;
esac
`;

const page = (textColour: string) =>
	`<!doctype html><html lang="en"><head><title>Rota</title><style>body{background:#fff;color:${textColour};font-family:Georgia}</style></head><body><h1>Rota</h1><p>Who is on duty this week, by day and by room.</p></body></html>\n`;

const temps: string[] = [];
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A throwaway home folder and project; `launcher` is a script, "real" for the installed engine, or absent. */
function harness(launcher?: string, limits: { editLimitMs?: number } = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "impeccable-check-"));
	temps.push(root);
	const home = path.join(root, "home");
	const project = path.join(home, "Projects", "clinic");
	fs.mkdirSync(project, { recursive: true });
	const skill = path.join(home, ".omp/agent/skills/impeccable");
	if (launcher === "real") {
		fs.mkdirSync(path.dirname(skill), { recursive: true });
		fs.symlinkSync(REAL_SKILL, skill);
	} else if (launcher) {
		fs.mkdirSync(path.join(skill, "scripts"), { recursive: true });
		fs.writeFileSync(path.join(skill, "scripts/impeccable"), launcher, { mode: 0o755 });
	}

	const handlers = new Map<string, Handler>();
	impeccableCheck({ on: (name: string, fn: Handler) => handlers.set(name, fn) } as never, {
		home,
		editLimitMs: limits.editLimitMs ?? 5000,
		stopLimitMs: 5000,
	});
	const ctx = { cwd: project, agent: { kind: "main" }, sessionManager: { getSessionId: () => path.basename(root) } };
	let calls = 0;

	const put = (file: string, text = page("#222")) => {
		const target = path.resolve(project, file);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, text);
		return target;
	};
	const result = async (toolName: string, details: unknown, extra: Record<string, unknown> = {}) => {
		const out = (await handlers.get("tool_result")?.(
			{
				type: "tool_result",
				toolName,
				toolCallId: `call-${++calls}`,
				input: {},
				content: [{ type: "text", text: "Saved." }],
				details,
				isError: false,
				...extra,
			},
			ctx,
		)) as { content: Content } | undefined;
		return out?.content.map(block => block.text);
	};
	const stop = async (extra: Record<string, unknown> = {}) =>
		(await handlers.get("session_stop")?.(
			{
				type: "session_stop",
				stop_hook_active: false,
				last_assistant_message: { role: "assistant", stopReason: "stop" },
				signal: new AbortController().signal,
				...extra,
			},
			ctx,
		)) as { continue: boolean; additionalContext: string } | undefined;
	/** What the fake launcher was sent; empty when no process ran. */
	const sent = (): Record<string, any>[] => {
		const log = path.join(home, ".impeccable/calls");
		return fs.existsSync(log)
			? fs.readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line))
			: [];
	};
	return { home, project, put, result, stop, sent };
}

describe("with the installed engine", () => {
	test("a page with light grey text on white gets a contrast finding after the tool's own text", async () => {
		const h = harness("real");
		const texts = await h.result("write", { resolvedPath: h.put("rota.html", page("#ccc")) });
		expect(texts?.[0]).toBe("Saved.");
		expect(texts?.[1]).toContain("rota.html");
		expect(texts?.[1]).toContain("[low-contrast]");
	});

	test("a clean page leaves the result as it was", async () => {
		const h = harness("real");
		expect(await h.result("write", { resolvedPath: h.put("rota.html") })).toBeUndefined();
	});

	test("neither pass leaves anything in the project, its git folder included", async () => {
		const h = harness("real");
		expect(Bun.spawnSync(["git", "init", "-q", h.project]).exitCode).toBe(0);
		const file = h.put("rota.html", page("#ccc"));
		const tree = () =>
			(fs.readdirSync(h.project, { recursive: true }) as string[])
				.sort()
				.map(name => `${name} ${fs.statSync(path.join(h.project, name)).size}`);
		const before = tree();
		expect(await h.result("write", { resolvedPath: file })).toBeDefined();
		await h.stop();
		expect(tree()).toEqual(before);
	});
});

describe("which files are checked", () => {
	test("sends the edited file in the shape the engine reads", async () => {
		const h = harness(FAKE);
		const file = h.put("rota.html");
		expect(await h.result("edit", { diff: "", path: file, op: "update" })).toEqual(["Saved.", "FAKE finding"]);
		expect(h.sent()).toHaveLength(1);
		expect(h.sent()[0]).toMatchObject({
			hook_event_name: "PostToolUse",
			cwd: h.project,
			tool_name: "Edit",
			tool_input: { file_path: file },
		});
	});

	test("an edit of several files checks each screen file and no other", async () => {
		const h = harness(FAKE);
		const [css, ts, tsx, gone, failed] = ["a.css", "b.ts", "c.TSX", "gone.html", "failed.html"].map(name => h.put(name));
		await h.result("edit", {
			diff: "",
			perFileResults: [
				{ path: css, diff: "", op: "update" },
				{ path: ts, diff: "", op: "update" },
				{ path: tsx, diff: "", op: "create" },
				{ path: gone, diff: "", op: "delete" },
				{ path: failed, diff: "", isError: true },
			],
		});
		expect(h.sent().map(event => event.tool_input.file_path)).toEqual([css, tsx]);
		// The engine drops a second event with the same id as a duplicate.
		expect(new Set(h.sent().map(event => event.tool_use_id)).size).toBe(2);
	});

	test("starts no process for other files, other tools, failed calls and writes that touch no file", async () => {
		const h = harness(FAKE);
		const html = h.put("rota.html");
		expect(await h.result("write", { resolvedPath: h.put("notes.md") })).toBeUndefined();
		expect(await h.result("write", { resolvedPath: h.put("server.ts") })).toBeUndefined();
		expect(await h.result("read", { resolvedPath: html })).toBeUndefined();
		expect(await h.result("write", { resolvedPath: html }, { isError: true })).toBeUndefined();
		expect(await h.result("write", { touchesNoFiles: true })).toBeUndefined();
		expect(await h.result("edit", undefined)).toBeUndefined();
		expect(await h.stop()).toBeUndefined();
		expect(h.sent()).toEqual([]);
	});

	test("skips vedant.to, its worktrees and links into it, but not a project with a similar name", async () => {
		const h = harness(FAKE);
		const site = h.put("../vedant.to/src/index.html");
		fs.symlinkSync(path.dirname(site), path.join(h.project, "site"));
		expect(await h.result("write", { resolvedPath: site })).toBeUndefined();
		expect(await h.result("write", { resolvedPath: h.put("../vedant.to-wt/diary/index.html") })).toBeUndefined();
		expect(await h.result("write", { resolvedPath: path.join(h.project, "site/index.html") })).toBeUndefined();
		expect(h.sent()).toEqual([]);
		expect(await h.result("write", { resolvedPath: h.put("../vedant-medical-centre/index.html") })).toBeDefined();
	});
});

describe("when the checker cannot answer", () => {
	test("a missing launcher leaves the result and the home folder alone", async () => {
		const h = harness();
		expect(await h.result("write", { resolvedPath: h.put("rota.html") })).toBeUndefined();
		expect(await h.stop()).toBeUndefined();
		expect(fs.existsSync(path.join(h.home, ".impeccable"))).toBe(false);
	});

	test("a hang is cut off at the limit, for all files of the call together", async () => {
		// The background child keeps the output open after the launcher itself is killed.
		const h = harness("#!/bin/sh\nsleep 3 &\nsleep 3\n", { editLimitMs: 300 });
		const files = ["a.html", "b.html", "c.html"].map(name => ({ path: h.put(name), diff: "" }));
		const started = performance.now();
		expect(await h.result("edit", { diff: "", perFileResults: files })).toBeUndefined();
		expect(performance.now() - started).toBeLessThan(1500);
	});

	const broken: [string, string][] = [
		["output that is not JSON", "echo oops"],
		["JSON of another shape", "echo '[null]'"],
		["null", "echo null"],
		["text that is not a string", `echo '{"hookSpecificOutput":{"additionalContext":5}}'`],
		["an error exit", "exit 3"],
	];
	for (const [label, body] of broken) {
		test(`${label} leaves the result alone`, async () => {
			const h = harness(`#!/bin/sh\n${body}\n`);
			expect(await h.result("write", { resolvedPath: h.put("rota.html") })).toBeUndefined();
			expect(await h.stop()).toBeUndefined();
		});
	}
});

describe("end-of-turn pass", () => {
	test("continues the run once with the findings, then lets it end", async () => {
		const h = harness(FAKE);
		const file = h.put("rota.html");
		await h.result("write", { resolvedPath: file });
		const first = await h.stop();
		expect(first?.continue).toBe(true);
		expect(first?.additionalContext).toContain("FAKE deep finding");
		// The fix itself edits a screen file again.
		await h.result("write", { resolvedPath: file });
		expect(await h.stop({ stop_hook_active: true })).toBeUndefined();
		// The next run gets its own pass, and only if it touched a screen file.
		expect(await h.stop()).toBeUndefined();
		await h.result("write", { resolvedPath: file });
		expect((await h.stop())?.continue).toBe(true);
	});

	test("does not restart a run that ended in an error or was stopped", async () => {
		const h = harness(FAKE);
		await h.result("write", { resolvedPath: h.put("rota.html") });
		expect(await h.stop({ last_assistant_message: { role: "assistant", stopReason: "error" } })).toBeUndefined();
		expect(await h.stop({ signal: AbortSignal.abort() })).toBeUndefined();
		expect(h.sent().filter(event => event.hook_event_name === "Stop")).toEqual([]);
	});
});
