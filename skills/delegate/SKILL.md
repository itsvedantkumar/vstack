---
name: delegate
description: "Use before spawning subagents with the task tool, or when subagents need to coordinate: brief template, file ownership, peer messaging over agent://, and the report format to require."
---

# Delegate

omp already runs subagents (`task`) and lets live agents message each other (`write agent://<id>`). This skill is the discipline around those tools: what a brief must carry, who owns what, when agents talk, and what comes back.

## Before spawning
- Spawn only for genuinely independent slices, or for read-only exploration while you keep working. One clear task is faster done yourself.
- All independent tasks go in ONE `task` call (`tasks[]`). Spawning one, waiting, then spawning the next is a serial loop.
- One owner per file. Two agents never edit the same file; give each a disjoint file set, or `isolated: true` and merge yourself.
- Shared facts (goal, interfaces, constraints) go in `context` once; per-task specifics go in each `task`.

## Brief template
Subagents start blank. Every brief stands alone:

```
TARGET:  what to do, the exact slice, and what is out of scope
FILES:   files this agent owns (one owner per file)
ACCEPT:  the command to run and the output that means done
REPORT:  under 200 words; PASS | ISSUES | BLOCKED; FACT:/FAIL:/CHANGED: lines with file:line or command output; no pasted file contents
```

A brief missing FILES or ACCEPT is underspecified: the agent should reply BLOCKED naming the field rather than guess.

## Talking between agents
- Peers reach each other with `write agent://<name>`; the parent steers a child the same way. Name tasks (`name`) so addresses are readable.
- Message a peer only when blocked on something it owns: an interface it is defining, a file it holds. Ask one concrete question; don't narrate progress.
- Contracts that several agents depend on belong in the shared `context` up front, so agents rarely need to talk at all.
- A sender needs `write` in its tool list. Peer messaging is off in plan mode.
- Never wait on a peer that is waiting on you: answer first.

## After
- Read every report; apply the done predicate per slice. A dropped or failed slice is listed, not silently retried serially.
- Merge isolated worktrees yourself, one writer, then run the checks once at the join.
- Return one table:

| # | task | verdict | evidence |
|---|------|---------|----------|
