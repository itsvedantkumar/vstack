---
description: Which agent and model suit which work, and how to brief and check them
condition: '\S'
scope: "tool:task"
agents: ["main"]
interruptMode: always
repeatMode: after-gap
---
Before this `task` call, check it against these, then send it again (unchanged if it already complies).

|Work|Agent|Model role|
|---|---|---|
|Locate code, survey unknown subsystems, research|`scout`|`smol`|
|Mechanical edits, data collection, docs, guides and changelogs (you check their facts against the code)|`sonic`|`smol`|
|Implementation slices, tests, investigations|`task`|`task` (Opus)|
|Visual work|`task`|`designer`|
|Independent review of a non-trivial diff|`reviewer`|`slow` (Fable, expensive: once per finished feature, never per slice or per fix round)|
|Security review, auth/infra/dependency changes|`security-reviewer`, `security-gate` skill|`slow`|
|Planning and hard architecture calls|you, in plan mode|`plan`|

- Message a running agent only to correct or clarify its own slice; never pile new work onto a running or finished agent: it fills its context and gets compacted, which costs more and loses detail. Agents coordinate directly over `agent://` messaging.
- A brief states the goal, the files the agent owns, what it takes and what it hands back, and the check that means done. Never tell a reviewer what not to flag.
- A finished agent's report is a claim: read its diff before you count the slice done.
- Check a review finding against the code before changing anything; push back on the ones that are wrong.
- A second opinion from a different model generation (e.g. an older Opus via `claude -p` or `omp -p --model`) is worth it only for high-stakes reviews or when you are stuck; say when you used one.
