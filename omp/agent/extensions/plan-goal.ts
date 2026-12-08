// Turns every approved plan into a goal.
//
// omp has no setting for this: goal mode and plan mode are mutually exclusive, and the
// model-facing `goal` tool is only mounted while goal mode is already on. So this extension
// remembers the plan the user approves in the interactive plan review, lets the plan's
// execution turn run, and once that turn ends enters goal mode with the plan as objective
// and starts one more turn. From then on goal mode keeps continuing until the agent marks
// the goal complete. `ctx.sessionModes` exists only in the interactive TUI main session,
// so print/RPC/ACP runs and subagents are untouched.
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const APPROVALS: Record<string, true> = { execute: true, compact: true, keep: true };
const RETRY_MS = 500;
const MAX_RETRIES = 40;

interface PendingGoal {
	objective: string;
	executionStarted: boolean;
}

export default function planGoal(pi: ExtensionAPI) {
	const reviews = new Map<string, { title: string; planFilePath: string }>();
	let pending: PendingGoal | undefined;

	pi.on("plan_review_requested", event => {
		reviews.set(event.reviewId, { title: event.title, planFilePath: event.planFilePath });
	});

	pi.on("plan_review_resolved", event => {
		const review = reviews.get(event.reviewId);
		reviews.delete(event.reviewId);
		if (!review || !event.choice || !APPROVALS[event.choice]) return;
		pending = {
			objective: `Complete the approved plan "${review.title}" (${review.planFilePath}): every step implemented and verified end to end.`,
			executionStarted: false,
		};
	});

	pi.on("agent_start", () => {
		if (pending) pending.executionStarted = true;
	});

	pi.on("agent_end", (event, ctx) => {
		if (!pending?.executionStarted || !ctx.sessionModes) return;
		const last = event.messages.at(-1);
		const interrupted = last?.role === "assistant" && last.stopReason === "aborted";
		const attempt = async (retriesLeft: number) => {
			const goal = pending;
			if (!goal || !ctx.sessionModes) return;
			const modes = ctx.sessionModes.getState();
			if (modes.goal.status !== "inactive") {
				pending = undefined; // a goal already exists; leave it alone
				return;
			}
			const result = await ctx.sessionModes.set({ mode: "goal", action: "enter", objective: goal.objective });
			if (!result.ok) {
				if (result.code === "busy" && retriesLeft > 0) {
					ctx.setTimeout(() => void attempt(retriesLeft - 1).catch(() => {}), RETRY_MS);
				} else if (result.code !== "busy") {
					pending = undefined;
					ctx.ui.notify(`plan-goal: could not start goal mode: ${result.message}`, "warning");
				}
				return;
			}
			pending = undefined;
			ctx.ui.notify("plan-goal: goal mode started for the approved plan", "info");
			if (interrupted) return; // user stopped the run; goal waits for their next prompt
			pi.sendUserMessage(
				"Goal mode is now on for the approved plan. Compare the plan file with what was actually done, finish anything outstanding, verify it end to end, and mark the goal complete only when every step is done and verified.",
			);
		};
		void attempt(MAX_RETRIES).catch(() => {});
	});
}
