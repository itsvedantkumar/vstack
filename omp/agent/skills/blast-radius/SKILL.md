---
name: blast-radius
description: "Use before shipping a risky change, or when reviewing a diff you don't trust: find what it breaks outside the diff, and prove the fact its safety rests on by running real code."
---

# Blast radius

Find what a change breaks elsewhere, before it ships. Listing callers is not the job (`lsp` references does that in a second); the job is the breakage a symbol search won't show. Adapted from pstack (cursor/plugins, MIT; see UPSTREAM.txt).

## Evidence ladder
For each fact the change's safety depends on, get as far down this list as is cheap, and say where it stopped:
1. Asserted. Worth nothing alone.
2. Pointed at: a real `file:line`, or the dependency's own source at the pinned version.
3. Reasoned: the failure path walked step by step and shown not to reach.
4. Run: a script or test calls the real code and fails loudly if the fact is wrong.
5. Reproduced in the running app.

Anything short of step 4 is reported as unproven.

Running code is for code the owner or you wrote. Read a stranger's change first, and run it only in a container or virtual machine without the owner's files, keys or network.

## Steps
1. Read the change: the diff, every symbol added, changed or removed, and what now behaves differently beyond what the diff spells out. Check history: `git log --oneline -20 -- <file>`, `git blame -L a,b <file>`, the PR discussion.
2. Find the one fact it is safe because of. Most scary-looking changes are safe because of a single invariant; establish it and most risks fall away together.
3. Look where grep stops: the library's source and version, timing (async, teardown, lifecycle), serialized forms (JSON payloads, DB columns, wire formats, other languages reading the same data), feature flags, code several hops downstream. Fan wide read-only searches out to `scout` agents.
4. Rate each risk honestly: likelihood, cost, `file:line`. Keep cleared risks in a separate list. Never invent a caller or API; an empty search is an answer.
5. Prove the key fact at step 4 and paste the output.

## Report
- **What it does**, including the non-obvious part.
- **The safety fact**, its ladder step, and the proof (or "unproven").
- **Risks**: how each breaks, where, how likely and how bad, how to check.
- **Cleared**: what was checked and why it is fine.
- **Before merge**: the cheapest test that would catch the real bug, ideally the script you wrote, added to the suite.
