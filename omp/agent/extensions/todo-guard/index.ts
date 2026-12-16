// Keeps the to-do list true at the two moments it was found stale.
//
// 1. Closing. omp only reminds the agent about open items when it stops; nothing stops it from
//    asking the close question, or calling `close_session`, while items still show as open. This
//    refuses both while any item is pending or in progress and lists the open items, so the agent
//    ticks what it finished or tells the owner what is not done. A `todo` call placed earlier in
//    the same response counts: omp fires `tool_call` for every call of a response before any runs.
// 2. Compaction. omp keeps the list but the rebuilt context says nothing about it, so the agent
//    loses its picture of it. After a compaction the list goes back into the agent's context:
//    straight away when the session is idle, else with the next tool result of the run, else
//    (the run ended first) with the next prompt.
//
// Main session only; subagents have no list of their own.
import type { ExtensionAPI, ExtensionContext, TodoPhase } from "@oh-my-pi/pi-coding-agent";

export interface TodoGuardDeps {
	/** The list as omp restores it from the session branch. */
	latestPhases: (entries: unknown[]) => TodoPhase[];
}

type Task = TodoPhase["tasks"][number];

const SHOWN_LIMIT = 20;
const DEFAULT_PHASE = "Tasks";
const MARKER: Record<Task["status"], string> = { completed: "x", in_progress: "/", pending: " ", abandoned: "-" };

const isOpen = (task: Task) => task.status === "pending" || task.status === "in_progress";

/** The close question `AGENTS.md` prescribes: "close this session or keep working". */
export function isCloseQuestion(html: unknown): boolean {
	return typeof html === "string" && /\bclos(e|ing)\b/i.test(html) && /\bkeep working\b/i.test(html);
}

/**
 * Applies one `todo` call to `phases` the way omp 19.5's `todo` tool does: a call with any error
 * (unknown task or phase, no target, duplicate item) changes nothing. Returns false for a call it
 * cannot apply; the guard then refuses the close, since this copy of omp's rules may reject a call
 * omp accepts (a `task` string omp splits into several known tasks, "a, b", is one example). The
 * in-progress promotion omp runs afterwards is not mirrored: it only relabels open items.
 */
export function applyTodoCall(phases: TodoPhase[], input: Record<string, unknown>): boolean {
	const next = structuredClone(phases);
	if (!applyOp(next, input)) return false;
	phases.splice(0, phases.length, ...next);
	return true;
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

const isStringArray = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");

function findTask(phases: TodoPhase[], content: string): { phase: TodoPhase; task: Task } | undefined {
	for (const phase of phases) {
		const task = phase.tasks.find(candidate => candidate.content === content);
		if (task) return { phase, task };
	}
	return undefined;
}

function inferOp(input: Record<string, unknown>, hasPhases: boolean): string | undefined {
	if (Array.isArray(input.list) && input.list.length > 0) return "init";
	if (strings(input.items).length === 0) return undefined;
	if (typeof input.phase === "string" && input.phase) return "append";
	return hasPhases ? undefined : "init";
}

/** Mutates `phases`; false means the real call fails and its changes must be discarded. */
function applyOp(phases: TodoPhase[], input: Record<string, unknown>): boolean {
	// omp's schema rejects these shapes, so the real call changes nothing.
	if (input.task !== undefined && typeof input.task !== "string" && !isStringArray(input.task)) return false;
	if (input.phase !== undefined && typeof input.phase !== "string") return false;
	if (input.items !== undefined && !isStringArray(input.items)) return false;
	const op = input.op === undefined ? inferOp(input, phases.length > 0) : input.op;
	const tasks = typeof input.task === "string" ? (input.task ? [input.task] : []) : strings(input.task);
	const phase = typeof input.phase === "string" ? input.phase : undefined;
	const items = strings(input.items);
	const named = tasks.length > 0 ? tasks : items;

	switch (op) {
		case "init":
			return init(phases, input.list, items, phase);
		case "start": {
			const hit = tasks.length === 1 ? findTask(phases, tasks[0]) : undefined;
			if (!hit) return false;
			for (const other of phases.flatMap(p => p.tasks)) if (other.status === "in_progress") other.status = "pending";
			hit.task.status = "in_progress";
			return true;
		}
		case "done":
		case "drop": {
			const targets = named.length > 0 ? named.map(content => findTask(phases, content)?.task) : phases.find(p => phase && p.name === phase)?.tasks;
			if (!targets || targets.some(task => !task)) return false;
			for (const task of targets as Task[]) task.status = op === "done" ? "completed" : "abandoned";
			return true;
		}
		case "rm": {
			if (named.length > 0) {
				const hits = named.map(content => findTask(phases, content));
				if (hits.some(hit => !hit)) return false;
				for (const hit of hits as { phase: TodoPhase; task: Task }[]) hit.phase.tasks = hit.phase.tasks.filter(t => t !== hit.task);
				return true;
			}
			const target = phases.find(p => phase && p.name === phase);
			if (!target) return false;
			target.tasks = [];
			return true;
		}
		case "append": {
			if (phase === "" || items.length === 0) return false;
			if (new Set(items).size !== items.length || items.some(content => findTask(phases, content))) return false;
			const all = phases.flatMap(p => p.tasks.map(task => ({ p, task })));
			const active = all.find(({ task }) => task.status === "in_progress") ?? all.find(({ task }) => task.status === "pending");
			const name = phase ?? active?.p.name ?? phases.at(-1)?.name ?? DEFAULT_PHASE;
			let target = phases.find(p => p.name === name);
			if (!target) {
				target = { name, tasks: [] };
				phases.push(target);
			}
			for (const content of items) target.tasks.push({ content, status: "pending" });
			return true;
		}
		default:
			return false;
	}
}

function init(phases: TodoPhase[], list: unknown, items: string[], phase: string | undefined): boolean {
	const flat = items.length > 0 ? [{ phase, items }] : undefined;
	const source = Array.isArray(list) && list.length > 0 ? list : (flat ?? (Array.isArray(list) ? list : undefined));
	if (!source) return false;
	const built: TodoPhase[] = [];
	const seen = new Set<string>();
	for (const entry of source) {
		if (typeof entry !== "object" || entry === null || !("items" in entry) || !Array.isArray(entry.items)) return false;
		const contents = strings(entry.items);
		if (contents.length === 0 || contents.length !== entry.items.length) return false;
		const name = "phase" in entry && typeof entry.phase === "string" && entry.phase ? entry.phase : DEFAULT_PHASE;
		if (built.some(p => p.name === name) || contents.some(content => seen.has(content))) return false;
		for (const content of contents) seen.add(content);
		built.push({ name, tasks: contents.map(content => ({ content, status: "pending" as const })) });
	}
	phases.splice(0, phases.length, ...built);
	return true;
}

function refusal(phases: TodoPhase[], what: string, unchecked: number): string {
	const open = phases.flatMap(phase => phase.tasks.filter(isOpen).map(task => ({ phase: phase.name, task })));
	const lines = open
		.slice(0, SHOWN_LIMIT)
		.map(({ phase, task }) => `- [${task.status === "in_progress" ? "in progress" : "pending"}] ${phase}: ${task.content}`);
	if (open.length > SHOWN_LIMIT) lines.push(`- ...and ${open.length - SHOWN_LIMIT} more`);
	return [
		`todo-guard: refused, ${what}.`,
		...(unchecked > 0
			? [
					`${unchecked} earlier \`todo\` call(s) in this response would fail as written, so the list cannot be confirmed. Check their results, then call this again in your next response.`,
				]
			: []),
		...(open.length > 0
			? [
					`The to-do list the owner reads still shows ${open.length} open item(s):`,
					...lines,
					"Tick each finished item (`todo`, op done). For anything not finished, tell the owner plainly what is not done instead of closing; drop it (op drop) only if the owner said to leave it. Then call this again. A `todo` call placed before this call in the same response counts.",
				]
			: []),
	].join("\n");
}

function listReminder(phases: TodoPhase[]): string | undefined {
	const tasks = phases.flatMap(phase => phase.tasks);
	const open = tasks.filter(isOpen).length;
	if (open === 0) return undefined;
	const body = phases.flatMap(phase => [phase.name, ...phase.tasks.map(task => `- [${MARKER[task.status]}] ${task.content}`)]);
	return [
		"<system-reminder>",
		`Context was compacted. The to-do list the owner reads has ${open} open of ${tasks.length} item(s):`,
		...body,
		"Keep it true: tick an item in the step that finishes it, and add every new request.",
		"</system-reminder>",
	].join("\n");
}

export function todoGuard(pi: ExtensionAPI, deps: TodoGuardDeps): void {
	/** Inputs of direct `todo` calls in the current response. */
	let sameResponse: Record<string, unknown>[] = [];
	/** A compaction happened and the model has not been shown the list since. */
	let owed = false;

	// No try/catch: a throw from a tool_call handler blocks the call, so an unreadable list refuses the close.
	const phasesNow = (ctx: ExtensionContext) => deps.latestPhases(ctx.sessionManager.getBranch());

	const appendNow = (ctx: ExtensionContext) => {
		owed = false;
		const text = listReminder(phasesNow(ctx));
		if (text) {
			pi.sendMessage({ customType: "todo-guard", content: text, display: false, attribution: "agent" }, { deliverAs: "nextTurn" });
		}
	};

	pi.on("turn_start", () => {
		sameResponse = [];
	});

	pi.on("tool_call", (event, ctx) => {
		const name = event.toolName;
		if (name !== "todo" && name !== "ask" && name !== "close_session") return;
		if (ctx.agent.kind !== "main") return;
		const input = event.input as Record<string, unknown>;
		if (name === "todo") {
			if (!event.parentToolCallId) sameResponse.push(input);
			return;
		}
		if (name === "ask" && !isCloseQuestion(input.html)) return;
		const phases = phasesNow(ctx);
		const unchecked = sameResponse.filter(call => !applyTodoCall(phases, call)).length;
		if (unchecked === 0 && !phases.some(phase => phase.tasks.some(isOpen))) return;
		const what = name === "ask" ? "the close question was not shown" : "the session was not closed";
		return { block: true, reason: refusal(phases, what, unchecked) };
	});

	pi.on("session_compact", (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		owed = true;
		if (ctx.isIdle()) appendNow(ctx);
	});

	pi.on("tool_result", (event, ctx) => {
		if (!owed || event.parentToolCallId || ctx.agent.kind !== "main") return;
		owed = false;
		// A successful todo result already shows the whole list.
		if (event.toolName === "todo" && !event.isError) return;
		const text = listReminder(phasesNow(ctx));
		return text ? { additionalContext: text } : undefined;
	});

	pi.on("agent_end", (_event, ctx) => {
		if (owed && ctx.agent.kind === "main") appendNow(ctx);
	});
}

export default function extension(pi: ExtensionAPI) {
	todoGuard(pi, { latestPhases: entries => pi.pi.getLatestTodoPhasesFromEntries(entries as never) });
}
