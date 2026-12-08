---
name: grill-me
description: "Use when the user wants a plan, design or decision stress-tested before it is built (\"grill me\", \"poke holes\", \"what am I missing\"): a round-based interview that settles every open decision."
---

# Grill me

Interview the user until both of you share one understanding of the plan. Adapted from mattpocock/skills (MIT; see THIRD_PARTY.md).

## Method
- Treat the plan as a decision tree: each decision opens the decisions that depend on it.
- Work in rounds. The frontier is every open decision whose prerequisites are settled. Ask the whole frontier in one round, with the `ask` tool when the answers are choices.
- Number each question and give your recommended answer with a one-line reason.
- A question that depends on another open question waits for a later round.
- Facts are your job, decisions are the user's. Look up anything the repo, docs or a quick experiment can answer (spawn a `scout` if it is wide) instead of asking. Only questions downstream of a pending lookup wait for it.
- After each round, recompute the frontier from the answers.

## Round format

```
Q1. <title>: <question, with options when there are choices>
→ Recommend: <answer>, because <reason>
```

## Done
The frontier is empty: every branch visited, nothing silently assumed. Summarize the settled decisions in a short list and get the user's confirmation before acting on them.
