import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { attentionSound, chooseClip, newestClip } from "./index";

type Handler = (event: unknown, ctx: unknown) => unknown;

// Plays settle on microtasks; draining them keeps the tests off the wall clock.
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

function harness(options: { env?: Record<string, string>; failPlay?: boolean; session?: "main" | "sub" | "headless" } = {}) {
	const handlers = new Map<string, Handler[]>();
	const pi = { on: (name: string, fn: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), fn]) };
	let clock = 0;
	let timers: { at: number; fn: () => void }[] = [];
	const plays: number[] = [];
	const warnings: string[] = [];
	const state = { idle: true, pending: false, loop: "inactive" };
	const session = options.session ?? "main";
	const ctx = {
		hasUI: session !== "headless",
		sessionModes: session === "main" ? { getState: () => ({ loop: { status: state.loop } }) } : undefined,
		isIdle: () => state.idle,
		hasPendingMessages: () => state.pending,
		setTimeout: (fn: () => void, ms: number) => timers.push({ at: clock + ms, fn }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	attentionSound(pi as never, {
		env: options.env ?? {},
		now: () => clock,
		play: async () => {
			plays.push(clock);
			if (options.failPlay) throw new Error("afplay exited 1: no audio device");
		},
	});
	const emit = async (name: string, event: unknown = {}) => {
		for (const handler of handlers.get(name) ?? []) handler(event, ctx);
		await flush();
	};
	const advance = async (ms: number) => {
		clock += ms;
		const due = timers.filter(t => t.at <= clock);
		timers = timers.filter(t => t.at > clock);
		for (const t of due) t.fn();
		await flush();
	};
	const start = (id: string, toolName: string) => emit("tool_execution_start", { toolCallId: id, toolName });
	const end = (id: string, toolName: string) => emit("tool_execution_end", { toolCallId: id, toolName });
	// One model loop: its reply arrives as message_end, then the loop's agent_end.
	const turn = async (stopReason: string, settle: Record<string, unknown> = {}) => {
		await emit("agent_start");
		await emit("message_end", { message: { role: "assistant", stopReason } });
		await emit("agent_end", { messages: [], ...settle });
	};
	return { handlers, state, plays, warnings, emit, advance, start, end, turn };
}

async function mainSession(options: Parameters<typeof harness>[0] = {}) {
	const h = harness(options);
	await h.emit("session_start");
	return h;
}

describe("turn end", () => {
	test("plays once the main session has stopped and stays idle", async () => {
		const h = await mainSession();
		await h.turn("stop");
		expect(h.plays).toEqual([]);
		await h.advance(1500);
		expect(h.plays).toEqual([1500]);
	});

	test("plays when the turn ended in an error", async () => {
		const h = await mainSession();
		await h.turn("error");
		await h.advance(1500);
		expect(h.plays).toHaveLength(1);
	});

	test("stays silent when the user stopped the turn", async () => {
		const h = await mainSession();
		await h.turn("aborted");
		await h.advance(1500);
		expect(h.plays).toEqual([]);
	});

	test("stays silent when a loop ended without any reply (deadline, cost cap)", async () => {
		const h = await mainSession();
		await h.emit("agent_start");
		await h.emit("agent_end", { messages: [] });
		await h.advance(1500);
		expect(h.plays).toEqual([]);
	});

	test("stays silent while waiting on background work, and when Esc ends that wait", async () => {
		const h = await mainSession();
		await h.turn("stop", { willContinue: true, awaitingAsyncWork: true });
		await h.advance(1500);
		await h.emit("agent_end", { messages: [] });
		await h.advance(1500);
		expect(h.plays).toEqual([]);
	});

	test("plays when background work woke the agent and it then finished", async () => {
		const h = await mainSession();
		await h.turn("stop", { willContinue: true, awaitingAsyncWork: true });
		await h.turn("stop");
		await h.advance(1500);
		expect(h.plays).toEqual([1500]);
	});

	test("an older loop's end arriving after the next loop started does not hide the next one's sound", async () => {
		const h = await mainSession();
		await h.emit("agent_start");
		await h.emit("message_end", { message: { role: "assistant", stopReason: "stop" } });
		await h.emit("agent_start");
		await h.emit("message_end", { message: { role: "assistant", stopReason: "stop" } });
		await h.emit("agent_end", { messages: [], willContinue: true }); // the first loop's late end
		await h.emit("agent_end", { messages: [] });
		await h.advance(1500);
		expect(h.plays).toEqual([1500]);
	});

	test("stays silent when a new turn starts before the sound is due", async () => {
		const h = await mainSession();
		await h.turn("stop");
		await h.advance(500);
		await h.emit("agent_start");
		await h.advance(1500);
		expect(h.plays).toEqual([]);
	});

	test("stays silent while the agent is busy or messages are queued", async () => {
		const h = await mainSession();
		h.state.idle = false;
		await h.turn("stop");
		await h.advance(1500);
		h.state.idle = true;
		h.state.pending = true;
		await h.turn("stop");
		await h.advance(1500);
		expect(h.plays).toEqual([]);
	});

	test("a running loop stays silent between iterations and plays when the loop ends", async () => {
		const h = await mainSession();
		h.state.loop = "active";
		await h.turn("stop");
		await h.advance(1500);
		expect(h.plays).toEqual([]);
		h.state.loop = "inactive";
		await h.emit("mode_changed", { previous: { loop: { status: "active" } }, state: { loop: { status: "inactive" } } });
		expect(h.plays).toEqual([1500]);
	});

	test("a loop paused with Esc stays silent", async () => {
		const h = await mainSession();
		await h.emit("mode_changed", { previous: { loop: { status: "active" } }, state: { loop: { status: "paused" } } });
		expect(h.plays).toEqual([]);
	});
});

describe("prompts that wait for the user", () => {
	test("an ask form plays once it is on screen", async () => {
		const h = await mainSession();
		await h.start("a1", "ask");
		await h.advance(100);
		expect(h.plays).toEqual([100]);
	});

	test("an ask batched behind a slower call plays only when that call ends", async () => {
		const h = await mainSession();
		await h.start("b1", "bash");
		await h.start("a1", "ask");
		await h.advance(5000);
		expect(h.plays).toEqual([]);
		await h.end("b1", "bash");
		await h.advance(100);
		expect(h.plays).toEqual([5100]);
	});

	test("an ask aborted with its batch stays silent", async () => {
		const h = await mainSession();
		await h.start("b1", "bash");
		await h.start("a1", "ask");
		await h.end("b1", "bash");
		await h.end("a1", "ask");
		await h.advance(100);
		expect(h.plays).toEqual([]);
	});

	test("a plan review and a tool approval each play at once", async () => {
		for (const name of ["plan_review_requested", "tool_approval_requested"]) {
			const h = await mainSession();
			await h.emit(name);
			expect(h.plays).toEqual([0]);
		}
	});

	test("other tool calls stay silent", async () => {
		const h = await mainSession();
		await h.start("b1", "bash");
		await h.end("b1", "bash");
		await h.advance(100);
		expect(h.plays).toEqual([]);
	});
});

describe("where it never plays", () => {
	test("subagents and headless runs get no handlers beyond session_start", async () => {
		for (const session of ["sub", "headless"] as const) {
			const h = harness({ session });
			await h.emit("session_start");
			expect([...h.handlers.keys()]).toEqual(["session_start"]);
		}
	});

	test("OMP_ATTENTION_SOUND=0 mutes it", async () => {
		const h = await mainSession({ env: { OMP_ATTENTION_SOUND: "0" } });
		expect(h.handlers.size).toBe(0);
	});
});

describe("no spam", () => {
	test("at most one sound per 10 seconds", async () => {
		const h = await mainSession();
		await h.emit("plan_review_requested");
		await h.advance(1000);
		await h.turn("stop");
		await h.advance(1500);
		expect(h.plays).toEqual([0]);
		await h.advance(7500);
		await h.turn("stop");
		await h.advance(1500);
		expect(h.plays).toEqual([0, 11_500]);
	});

	test("a second session_start does not double the handlers", async () => {
		const h = await mainSession();
		await h.emit("session_start");
		await h.emit("plan_review_requested");
		await h.advance(20_000);
		await h.emit("plan_review_requested");
		expect(h.plays).toEqual([0, 20_000]);
		expect(h.handlers.get("plan_review_requested")).toHaveLength(1);
	});

	test("a failed play warns once, then the session stays silent", async () => {
		const h = await mainSession({ failPlay: true });
		await h.emit("plan_review_requested");
		expect(h.warnings).toHaveLength(1);
		expect(h.warnings[0]).toContain("no audio device");
		await h.advance(30_000);
		await h.emit("plan_review_requested");
		expect(h.plays).toEqual([0]);
		expect(h.warnings).toHaveLength(1);
	});
});

describe("turn end, from the run's own messages", () => {
	test("plays when a failed reply was pruned from the context before the run ended", async () => {
		const h = await mainSession();
		await h.emit("agent_start");
		await h.emit("message_end", { message: { role: "assistant", stopReason: "error" } });
		await h.emit("agent_end", { messages: [{ role: "user" }] });
		await h.advance(1500);
		expect(h.plays).toEqual([1500]);
	});
});

describe("chooseClip", () => {
	let dir: string | undefined;
	afterEach(() => {
		if (dir) fs.rmSync(dir, { recursive: true, force: true });
		dir = undefined;
	});
	const fresh = () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "attention-"));
		return dir;
	};

	test("OMP_ATTENTION_SOUND naming a file plays that file", () => {
		const d = fresh();
		fs.writeFileSync(path.join(d, "attention.mp3"), "x");
		fs.writeFileSync(path.join(d, "mine.wav"), "x");
		expect(chooseClip({ OMP_ATTENTION_SOUND: path.join(d, "mine.wav") }, d)).toBe(path.join(d, "mine.wav"));
	});

	test("OMP_ATTENTION_SOUND naming a missing file says so", () => {
		const d = fresh();
		expect(() => chooseClip({ OMP_ATTENTION_SOUND: path.join(d, "nope.mp3") }, d)).toThrow(
			`OMP_ATTENTION_SOUND: no file at ${path.join(d, "nope.mp3")}`,
		);
	});

	test("a dropped-in clip beats the rendered default, whatever their file times", () => {
		const d = fresh();
		fs.writeFileSync(path.join(d, "attention.mp3"), "x");
		fs.writeFileSync(path.join(d, "default-voice.m4a"), "x"); // touched after the user's clip
		expect(chooseClip({}, d)).toBe(path.join(d, "attention.mp3"));
	});

	test("falls back to the rendered default, then to nothing (render one)", () => {
		const d = fresh();
		expect(chooseClip({}, d)).toBeUndefined();
		fs.writeFileSync(path.join(d, "default-voice.m4a"), "x");
		expect(chooseClip({}, d)).toBe(path.join(d, "default-voice.m4a"));
	});
});

describe("newestClip", () => {
	let dir: string | undefined;
	afterEach(() => {
		if (dir) fs.rmSync(dir, { recursive: true, force: true });
		dir = undefined;
	});

	test("finds nothing in a missing or empty folder", () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "attention-"));
		expect(newestClip(path.join(dir, "missing"))).toBeUndefined();
		expect(newestClip(dir)).toBeUndefined();
	});

	test("picks the attention.* file added last, even with an old modification time", () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "attention-"));
		const add = (name: string) => fs.writeFileSync(path.join(dir as string, name), "x");
		add("attention.m4a"); // the rendered default
		add("attention.mp3"); // the user's clip, dropped in later...
		fs.utimesSync(path.join(dir, "attention.mp3"), 1e9, 1e9); // ...keeping its 2001 modification time
		add(".attention-123.m4a"); // a render in progress
		add("other.wav");
		const ctime = (name: string) => fs.statSync(path.join(dir as string, name)).ctimeMs;
		expect(ctime("attention.mp3")).toBeGreaterThan(ctime("attention.m4a"));
		expect(newestClip(dir)).toBe(path.join(dir, "attention.mp3"));
	});
});
