---
name: speed
description: "Read before planning work on something slow, heavy or costly: \"it's slow\", \"make it faster\", \"too heavy\", \"uses too much memory\", slow page loads, big bundles, long builds, high bills or token use. Measures first, sets a target number, fixes the biggest cause, and measures again the same way."
---

# Speed

## 1. Measure first
- Turn the slowness into a number: time, memory, bundle size, request count, Lighthouse score, cost. Same command and same input every time.
- A slowness the owner reported is the baseline; do not rerun the full slow case just to see it. Build a smaller input that shows the same problem in seconds and iterate on that.

## 2. Set a target
- Write the target in the plan ("page loads under 1.5 s on a phone", "report runs under 10 s"). Stop when you reach it.

## 3. Find the biggest cause
- Profile instead of guessing: a profiler, the browser's performance panel, `EXPLAIN` for queries, a bundle analyzer, timings per step. Rank the causes by their share of the total.
- Usual suspects: the same work repeated in a loop (one query per row, re-reading files), expensive results not cached, everything loaded up front, oversized images and assets, slow calls made one after another that could run together.

## 4. Fix the biggest one, keep behavior
- Fix the top cause first and measure again before touching the next.
- Existing tests stay green. A fix that changes logic (caching, batching, parallel calls) gets its own test, including the stale or failed case.
- Do not trade correctness or readability for speed past the target.

## 5. Measure after
- Same measurement, same input. Report before, after and the target in one table.

## Proof before "done"
- [ ] the measurement before, with its command and input
- [ ] the target number
- [ ] the profile or timings that named the biggest cause
- [ ] tests still passing
- [ ] the same measurement after, compared with the target
