// Tests of ../plan-goal.ts. They live in a folder without an index.ts, because omp
// loads every .ts file directly in extensions/ as an extension.
import { describe, expect, test } from "bun:test";
import planGoal from "../plan-goal";

type Handler = (event: unknown, ctx: unknown) => unknown;

async function approvedPlan() {
	const handlers = new Map<string, Handler>();
	const timers: (() => void)[] = [];
	const sent: string[] = [];
	const goals: string[] = [];
	const state = { busy: false };
	planGoal({ on: (name: string, fn: Handler) => handlers.set(name, fn), sendUserMessage: (text: string) => sent.push(text) } as never);
	const ctx = {
		sessionModes: {
			getState: () => ({ goal: { status: goals.length ? "active" : "inactive" } }),
			set: async (request: { objective: string }) => {
				if (state.busy) return { ok: false, code: "busy", message: "busy" };
				goals.push(request.objective);
				return { ok: true };
			},
		},
		setTimeout: (fn: () => void) => timers.push(fn),
		ui: { notify: () => {} },
	};
	const flush = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	};
	const emit = async (name: string, event: unknown = {}) => {
		handlers.get(name)?.(event, ctx);
		await flush();
	};
	const retry = async () => {
		for (const fn of timers.splice(0)) fn();
		await flush();
	};
	// omp passes the whole session context to agent_end, so an old reply is still in it.
	const messages: unknown[] = [];
	const turn = async (stopReason: string, end: object = {}) => {
		const message = { role: "assistant", stopReason };
		messages.push(message);
		await emit("agent_start");
		await emit("message_end", { message });
		await emit("agent_end", { messages, ...end });
	};
	await emit("plan_review_requested", { reviewId: "r", title: "Plan", planFilePath: "local://plan.md" });
	await emit("plan_review_resolved", { reviewId: "r", choice: "execute" });
	return { emit, turn, retry, messages, state, sent, goals };
}

describe("plan-goal", () => {
	test("pins the goal and starts one more turn when the execution turn ends", async () => {
		const h = await approvedPlan();
		await h.turn("stop");
		expect(h.goals).toEqual([expect.stringContaining('"Plan" (local://plan.md)')]);
		expect(h.sent).toHaveLength(1);
	});

	test("keeps trying while omp is still busy", async () => {
		const h = await approvedPlan();
		h.state.busy = true;
		await h.turn("stop");
		expect(h.goals).toEqual([]);
		h.state.busy = false;
		await h.retry();
		expect([h.goals.length, h.sent.length]).toEqual([1, 1]);
	});

	test("a stopped turn pins the goal but starts nothing", async () => {
		const h = await approvedPlan();
		await h.turn("aborted");
		expect([h.goals.length, h.sent.length]).toEqual([1, 0]);
	});

	test("waits for background work, and starts nothing when the user ends that wait", async () => {
		const h = await approvedPlan();
		await h.turn("stop", { willContinue: true, awaitingAsyncWork: true });
		expect([h.goals.length, h.sent.length]).toEqual([0, 0]);
		await h.emit("agent_end", { messages: h.messages });
		expect([h.goals.length, h.sent.length]).toEqual([1, 0]);
	});

	test("goes on when background work woke the agent and it then finished", async () => {
		const h = await approvedPlan();
		await h.turn("stop", { willContinue: true, awaitingAsyncWork: true });
		await h.turn("stop");
		expect([h.goals.length, h.sent.length]).toEqual([1, 1]);
	});

	test("a stop cancels the attempt an earlier end left waiting", async () => {
		const h = await approvedPlan();
		h.state.busy = true;
		await h.turn("stop");
		await h.turn("aborted");
		h.state.busy = false;
		await h.retry();
		expect([h.goals.length, h.sent.length]).toEqual([1, 0]);
	});
});
