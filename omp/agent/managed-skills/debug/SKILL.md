---
name: debug
description: "Read before planning or answering when something is broken or wrong, even when asked as a question: \"it's broken\", \"this number is wrong\", \"why does it…\", errors, crashes, flaky tests, wrong output, a page that won't load."
---

# Debug

## 1. Reproduce first
- Make the failure happen on demand: the exact command, input, page or test. Write it down.
- Cannot reproduce yet: gather evidence (logs, session files, network panel, versions, environment) until you can. Never fix blind.
- A symptom the owner reported is a fact. Do not argue it away.

## 2. Find the cause, not the spot
- One hypothesis at a time, each tested with the cheapest experiment: a print, a smaller input, `git bisect`, a debugger. Note what each experiment ruled out.
- The cause is proven when you can explain the whole chain from cause to what the user saw, and changing the cause changes the symptom.
- Several parts in a chain (browser, server, queue, database): record once what goes into and comes out of each boundary, and find the first place the data is wrong. When something similar works elsewhere, compare the two side by side before guessing.
- A wrong number: recompute one case by hand from the raw data and compare step by step.

## 3. Fix with a test
- Write a test that reproduces the bug and fails. Fix the cause where it lives, not the symptom: no special case for the input that crashed, no silenced error. The test passes.
- Re-run the original reproduction for real.

## 4. The same mistake elsewhere
- Search the codebase for the same pattern (the same call, the same assumption, copied code). Fix each hit or list it in the report.

## 5. When stuck
- After 3 failed fixes, stop patching. Write down what you know, what you ruled out and what you assumed.
- Question the assumptions: wrong file, stale build or cache, another environment, another version, the wrong process.
- Rethink the design, and get a second opinion (`reviewer` or an older model) if still stuck.

## Proof before "done"
- [ ] the reproduction (steps or command) and its output before the fix
- [ ] the cause, with the evidence that proves it
- [ ] a test that fails without the fix and passes with it
- [ ] the reproduction re-run after the fix
- [ ] the search for the same mistake elsewhere, and what it found
