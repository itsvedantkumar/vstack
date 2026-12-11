---
name: grill-me
description: "Use for an in-depth plan (big changes, big public-facing changes, anything hard to undo), at each milestone of a build, and whenever the owner says \"grill me\", \"in-depth\", \"poke holes\" or \"what am I missing\": turns the owner's free-form context into a short brief, asks every open decision as multiple choice with a recommended default, and runs progress check-ins that never block the work. Not for short plans or quick tasks."
---

# Grill me

The owner gives context by talking freely and expects to be questioned often, like an eager intern reporting to a hands-on founder: many questions, frequent progress, no requests for permission. Adapted from the `grill-me` skill in mattpocock/skills (MIT; see `LICENSE` and `UPSTREAM.txt`).

## 1. Brief first
Turn what the owner said into a brief of at most ten lines: the goal, who it is for, what good looks like, the constraints, and what is still open. Show it; the first round of questions corrects it.

## 2. Rounds
- Treat the work as a decision tree: each decision opens the decisions that depend on it. The frontier is every open decision whose prerequisites are settled.
- Ask the whole frontier in one round with the `ask` tool, three to six questions. Each is multiple choice in plain language, with your recommendation preselected and a one-line reason.
- A question that depends on an open answer waits for a later round. Recompute the frontier after each round.
- Facts are your job: look up anything the repo, the docs, a `scout` or a quick experiment can answer. Ask only about intent, tradeoffs, priorities and taste.
- Cover why and for whom, what done means, the scope edges, taste (naming, look, level of polish) and what the owner would hate.
- An unanswered question takes its recommended default. Record it as an assumption and keep going.

## 3. Check-ins during the build
- At each real milestone (a slice works, a screen renders, a choice has become visible), roughly every 20 to 40 minutes of work, post a progress note by writing Markdown to `out://`, which shows it without ending the turn.
- The note has two or three plain sentences on what is done and what comes next, a screenshot or picture when there is something to look at, and the proof it works (test result, link, number). Leave cost out.
- When the milestone exposes a taste or direction choice, follow the note with one `ask` round of one to three questions, defaults preselected. Unanswered: continue on the default.
- Ask for opinions, never for permission. The only stops are the irreversible actions listed in `AGENTS.md`.

## 4. Keep what you learn
- When an answer reveals a durable preference (how the owner thinks, taste, risk appetite, a recurring constraint), `retain` it with `scope: global` so later sessions do not ask again. Decisions about one project go to project scope.
- Before a round, `recall` the topic and drop any question that memory already answers.

## Done
The frontier is empty: every branch visited, nothing silently assumed. List the settled decisions, and the assumptions taken by default, in the plan or the report.
