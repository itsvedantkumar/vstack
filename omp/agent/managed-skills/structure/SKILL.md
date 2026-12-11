---
name: structure
description: "Read before planning a new project or answering a structural choice: \"start a new project\", \"how should this be organised\", \"should I use X or Y\" for a database, framework, hosting, storage or language, splitting or merging services, a large refactor. Maps what exists, picks the simplest design that works, names who owns what and how each part fails, and writes the decision down."
---

# Structure

## 1. Map what exists
- Before designing, map what is already there: repos, services, data stores, who calls whom, where data lives, what runs on a schedule. Send a `scout` for unfamiliar code. Reuse beats new.

## 2. The simplest design that works
- Write the requirements that actually constrain the design: who uses it, how much data, uptime, cost (the owner runs on free tiers), and who maintains it (agents plus an owner who is not an engineer).
- Pick the simplest design that meets them: fewest moving parts, boring well-documented tools, one language per project where possible, managed services over self-run ones.
- Name 1 or 2 alternatives you rejected, with one line each on why.
- Look up current docs (Context7) for every library and service you pick: versions, limits, free-tier caps.

## 3. Who owns what, and how it fails
- For each part: what it owns (data, decisions), how others talk to it, and what happens when it fails or is slow: what the user sees, whether data is lost, whether it retries. Every part has an answer.
- Data: where the source of truth lives, how it is backed up, how its shape changes later.
- Secrets: where they live, who can read them, the least access each needs.

## 4. Write it down
- Commit the decision in the repo (`docs/decisions/NNNN-title.md`, or an architecture section in the README): context, decision, alternatives, consequences.
- Add `.omp/AGENTS.md` with the build, test, lint and run commands.
- Start the skeleton with tests, lint and a CI check from day one (see `ship`).

## Proof before "done"
- [ ] the map of what exists
- [ ] the chosen design, the requirements it meets and the rejected alternatives
- [ ] each part's owner, interface and failure behavior
- [ ] the decision record committed in the repo
- [ ] a skeleton that builds, tests and runs
