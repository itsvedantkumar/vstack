import { describe, expect, test } from "bun:test";
import { todoGuard } from "./index";

type Handler = (event: unknown, ctx: unknown) => unknown;
type Status = "pending" | "in_progress" | "completed" | "abandoned";
type Phase = { name: string; tasks: { content: string; status: Status }[] };

const FIXTURE: Phase[] = [
	{
		name: "Build",
		tasks: [
			{ content: "wire form", status: "completed" },
			{ content: "add tests", status: "in_progress" },
		],
	},
	{
		name: "Ship",
		tasks: [
			{ content: "deploy", status: "pending" },
			{ content: "old idea", status: "abandoned" },
		],
	},
];

const CLOSE_FORM = `<form>
  <fieldset>
    <legend>Close this session or keep working?</legend>
    <label><input type="radio" name="next" value="close"> Close session</label>
    <label><input type="radio" name="next" value="keep" checked> Keep working</label>
  </fieldset>
</form>`;

const FAILS = "1 earlier `todo` call(s) in this response would fail as written";

const DB_FORM = `<form>
  <fieldset>
    <legend>Which database should the app use?</legend>
    <label><input type="radio" name="db" value="sqlite" checked> SQLite</label>
    <label><input type="radio" name="db" value="postgres"> Postgres</label>
  </fieldset>
</form>`;

function harness(options: { kind?: "main" | "sub"; phases?: Phase[] } = {}) {
	const handlers = new Map<string, Handler[]>();
	const sent: { message: Record<string, unknown>; options: Record<string, unknown> | undefined }[] = [];
	const state = { idle: true, failRead: false, phases: structuredClone(options.phases ?? FIXTURE) };
	const pi = {
		on: (name: string, fn: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
		sendMessage: (message: Record<string, unknown>, opts?: Record<string, unknown>) =>
			sent.push({ message, options: opts }),
	};
	const ctx = {
		agent: { kind: options.kind ?? "main" },
		isIdle: () => state.idle,
		sessionManager: { getBranch: () => [] },
	};
	todoGuard(pi as never, {
		latestPhases: () => {
			if (state.failRead) throw new Error("branch unreadable");
			return structuredClone(state.phases) as never;
		},
	});
	const emit = (name: string, event: Record<string, unknown> = {}): unknown => {
		let result: unknown;
		for (const handler of handlers.get(name) ?? []) result = handler({ type: name, ...event }, ctx);
		return result;
	};
	const call = (toolName: string, input: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
		emit("tool_call", { toolName, toolCallId: `call-${toolName}`, input, ...extra }) as
			| { block: boolean; reason: string }
			| undefined;
	const close = () => call("close_session", { folder: "/tmp/x" });
	const askClose = () => call("ask", { html: CLOSE_FORM });
	const result = (toolName: string, extra: Record<string, unknown> = {}) =>
		emit("tool_result", { toolName, toolCallId: `r-${toolName}`, input: {}, content: [], isError: false, ...extra }) as
			| { additionalContext: string }
			| undefined;
	return { state, sent, emit, call, close, askClose, result };
}

describe("close guard", () => {
	test("refuses close_session while items are open and names only the open ones", () => {
		const h = harness();
		const out = h.close();
		expect(out?.block).toBe(true);
		expect(out?.reason).toContain("todo-guard");
		expect(out?.reason).toContain("the session was not closed");
		expect(out?.reason).toContain("[in progress] Build: add tests");
		expect(out?.reason).toContain("[pending] Ship: deploy");
		expect(out?.reason).not.toContain("wire form");
		expect(out?.reason).not.toContain("old idea");
	});

	test("refuses the close question but lets every other ask through", () => {
		const h = harness();
		const out = h.askClose();
		expect(out?.block).toBe(true);
		expect(out?.reason).toContain("the close question was not shown");
		expect(h.call("ask", { html: DB_FORM })).toBeUndefined();
		expect(h.call("ask", {})).toBeUndefined();
	});

	test("lets the close through when every item is done or dropped, or there is no list", () => {
		const finished = harness({
			phases: [
				{
					name: "Build",
					tasks: [
						{ content: "a", status: "completed" },
						{ content: "b", status: "abandoned" },
					],
				},
			],
		});
		expect(finished.close()).toBeUndefined();
		expect(finished.askClose()).toBeUndefined();
		const empty = harness({ phases: [] });
		expect(empty.close()).toBeUndefined();
		expect(empty.askClose()).toBeUndefined();
	});

	test("lists at most 20 open items", () => {
		const tasks = Array.from({ length: 23 }, (_, i) => ({ content: `item ${i + 1}`, status: "pending" as const }));
		const out = harness({ phases: [{ name: "Big", tasks }] }).close();
		expect(out?.reason).toContain("23 open item(s)");
		expect(out?.reason).toContain("item 20\n");
		expect(out?.reason).not.toContain("item 21");
		expect(out?.reason).toContain("- ...and 3 more");
	});

	describe("todo calls earlier in the same response", () => {
		const allowed: [string, Record<string, unknown>[]][] = [
			["both open items by name", [{ op: "done", task: ["add tests", "deploy"] }]],
			[
				"each phase",
				[
					{ op: "done", phase: "Build" },
					{ op: "done", phase: "Ship" },
				],
			],
			[
				"tick one, drop the other",
				[
					{ op: "done", task: "add tests" },
					{ op: "drop", task: "deploy" },
				],
			],
			[
				"named in items",
				[{ op: "done", items: ["add tests", "deploy"] }],
			],
			[
				"remove a phase, tick the rest",
				[
					{ op: "rm", phase: "Ship" },
					{ op: "done", task: "add tests" },
				],
			],
			["an explicit empty init", [{ op: "init", list: [] }]],
		];
		for (const [label, calls] of allowed) {
			test(`counts: ${label}`, () => {
				const h = harness();
				h.emit("turn_start");
				for (const input of calls) expect(h.call("todo", input)).toBeUndefined();
				expect(h.askClose()).toBeUndefined();
				expect(h.close()).toBeUndefined();
			});
		}

		const refused: [string, Record<string, unknown>, string[], string[]][] = [
			["one task", { op: "done", task: "add tests" }, ["deploy"], ["add tests"]],
			["one phase", { op: "done", phase: "Build" }, ["deploy"], ["add tests"]],
			["an unknown task", { op: "done", task: "nope" }, [FAILS, "add tests", "deploy"], []],
			["a batch with an unknown task", { op: "done", task: ["add tests", "nope"] }, [FAILS, "add tests", "deploy"], []],
			["done without a target (omp rejects it)", { op: "done" }, [FAILS, "add tests", "deploy"], []],
			["an unknown phase", { op: "done", phase: "Nope" }, [FAILS, "add tests", "deploy"], []],
			["a task that is not text", { op: "done", task: 5, phase: "Build" }, [FAILS, "add tests", "deploy"], []],
			["items that are not all text", { op: "done", items: ["add tests", "deploy", 7] }, [FAILS, "add tests", "deploy"], []],
			["start", { op: "start", task: "wire form" }, ["wire form"], []],
			["append to the active phase", { op: "append", items: ["write docs"] }, ["[pending] Build: write docs"], []],
			["init", { op: "init", list: [{ phase: "New", items: ["only one"] }] }, ["only one"], ["deploy"]],
			["init with no op", { list: [{ phase: "New", items: ["only one"] }] }, ["only one"], ["deploy"]],
			["flat init", { op: "init", items: ["solo"] }, ["Tasks: solo"], ["deploy"]],
		];
		for (const [label, input, names, absent] of refused) {
			test(`still refuses: ${label}`, () => {
				const h = harness();
				h.emit("turn_start");
				h.call("todo", input);
				const out = h.askClose();
				expect(out?.block).toBe(true);
				for (const name of names) expect(out?.reason).toContain(name);
				for (const name of absent) expect(out?.reason).not.toContain(name);
			});
		}
	});

	test("refuses when an earlier call cannot be checked, even if the list it read is finished", () => {
		const h = harness({ phases: [{ name: "P", tasks: [{ content: "a", status: "completed" }] }] });
		h.emit("turn_start");
		h.call("todo", { op: "init", list: [{ phase: "New", items: [] }] });
		const out = h.close();
		expect(out?.block).toBe(true);
		expect(out?.reason).toContain(FAILS);
		expect(out?.reason).not.toContain("open item(s)");
		h.emit("turn_start");
		expect(h.close()).toBeUndefined();
	});

	test("a todo call from an earlier response or from inside eval does not count", () => {
		const h = harness();
		h.emit("turn_start");
		h.call("todo", { op: "done", task: ["add tests", "deploy"] });
		h.emit("turn_start");
		expect(h.close()?.block).toBe(true);

		const nested = harness();
		nested.emit("turn_start");
		nested.call("todo", { op: "done", task: ["add tests", "deploy"] }, { parentToolCallId: "eval-1" });
		expect(nested.close()?.block).toBe(true);
	});

	test("refuses (throws) when the list cannot be read", () => {
		const h = harness();
		h.state.failRead = true;
		expect(() => h.close()).toThrow("branch unreadable");
		expect(() => h.askClose()).toThrow("branch unreadable");
	});

	test("ignores unrelated tools even when the list cannot be read", () => {
		const h = harness();
		h.state.failRead = true;
		expect(h.call("bash", { command: "ls" })).toBeUndefined();
	});

	test("leaves subagents alone", () => {
		const h = harness({ kind: "sub" });
		expect(h.close()).toBeUndefined();
		expect(h.askClose()).toBeUndefined();
	});
});

describe("after compaction", () => {
	test("idle: puts the whole list back into context once", () => {
		const h = harness();
		h.emit("session_compact");
		expect(h.sent).toHaveLength(1);
		const [{ message, options }] = h.sent;
		expect(message.customType).toBe("todo-guard");
		expect(message.display).toBe(false);
		expect(options?.deliverAs).toBe("nextTurn");
		expect(options?.triggerTurn).toBeUndefined();
		const content = String(message.content);
		expect(content).toContain("2 open of 4");
		expect(content).toContain("Build\n");
		expect(content).toContain("- [x] wire form");
		expect(content).toContain("- [/] add tests");
		expect(content).toContain("- [ ] deploy");
		expect(content).toContain("- [-] old idea");
		expect(h.result("bash")).toBeUndefined();
		h.emit("agent_end");
		expect(h.sent).toHaveLength(1);
	});

	test("mid-run: the next direct tool result carries the list, once", () => {
		const h = harness();
		h.state.idle = false;
		h.emit("session_compact");
		expect(h.sent).toHaveLength(0);
		expect(h.result("bash")?.additionalContext).toContain("- [ ] deploy");
		expect(h.result("bash")).toBeUndefined();
		h.emit("agent_end");
		expect(h.sent).toHaveLength(0);
	});

	test("mid-run: nested results wait, a successful todo result settles it, a failed one does not", () => {
		const h = harness();
		h.state.idle = false;
		h.emit("session_compact");
		expect(h.result("read", { parentToolCallId: "eval-1" })).toBeUndefined();
		expect(h.result("todo", { isError: true })?.additionalContext).toContain("deploy");

		h.emit("session_compact");
		expect(h.result("todo")).toBeUndefined();
		expect(h.result("bash")).toBeUndefined();
	});

	test("end of run with nothing to attach to: one nextTurn message", () => {
		const h = harness();
		h.state.idle = false;
		h.emit("session_compact");
		h.emit("agent_end");
		expect(h.sent).toHaveLength(1);
		expect(h.sent[0].options?.deliverAs).toBe("nextTurn");
		h.emit("agent_end");
		expect(h.sent).toHaveLength(1);
	});

	test("adds nothing when no item is open, or in a subagent", () => {
		const done = harness({ phases: [{ name: "P", tasks: [{ content: "a", status: "completed" }] }] });
		done.emit("session_compact");
		expect(done.sent).toHaveLength(0);
		const sub = harness({ kind: "sub" });
		sub.emit("session_compact");
		sub.emit("agent_end");
		expect(sub.sent).toHaveLength(0);
	});
});
