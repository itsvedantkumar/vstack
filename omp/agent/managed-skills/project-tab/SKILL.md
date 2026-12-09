---
name: project-tab
description: "When the user brings up a different project than the current session's, hand it off: write a brief, then open (or reuse) a dedicated Ghostty tab running omp in that project's folder and start it on the brief. Keeps one project per session."
---

# One project per session: hand off to a project tab

Use when a request belongs to a different project or repo than this session's. The user doesn't want to manage this; do it for them, then say one line about it ("Started <project> in its own tab").

## 1. Write the brief
- Path: `~/.omp/agent/handoffs/<project>-<YYYY-MM-DD>.md` (`mkdir -p` first).
- Contents:
  - the user's request, verbatim plus clarifications;
  - hard constraints they stated;
  - relevant findings or research from this session (paste them; the new session can't see this one);
  - the target folder or repo;
  - what "done" means.
- The brief is self-contained. Never point at this session's transcript.

## 2. Reuse or open the tab (macOS Ghostty, via eval `computer`)
- Each Ghostty tab is its own macOS window and the ids change. Always resolve fresh with `await computer.window({ app: "Ghostty" })`; never cache an id.
- Read the tab bar: `win.ax({ maxDepth: 6 })` lists `tabgroup "tab bar"` with one `radio` per tab, titled by its omp session name.
  - If a tab for that project already runs omp, select it (`win.ref(<radio>).press()`) and type the request there instead of opening a new one.
- Otherwise press `cmd+t` exactly ONCE, wait about 1.5 s, then re-read AX.
  - Confirm a new selected tab exists whose textarea shows a fresh shell prompt.
  - Never type until you've confirmed this: typing into the wrong tab would land in this session's own input.
- Type into that tab's textarea element:
  `cd <project dir> && omp 'Read ~/.omp/agent/handoffs/<file>.md and execute it end to end.'`
  then `press("enter")`.
- Verify: after about 4 s, the selected tab's title starts with `π` (an omp session). Report the tab number.
- Screen recording may be denied for Ghostty; use AX only, never screenshots.
- If you created a stray empty tab, close only that one (its `Close tab` button). Leave tabs you didn't create alone.

## 3. Back to work
Continue this session's own project. Don't do the other project's work here, and don't install or modify that project's tooling from this session.

## Project folders
Repos live under `~/Projects/<name>`. Work with no repo goes to `~/Projects/misc/<category>`: `setup` (omp, shell, machine), `research` (questions, evaluations), `ops` (live accounts and infra without a repo), `github` (GitHub account/profile admin), `scratch` (anything else); `~/Projects/misc/README.md` is the current list. A repo with no local checkout yet: clone it into `~/Projects/<name>` first.

Create the target folder yourself, never ask: `mkdir -p` it, and for a new project or new misc category add `.omp/AGENTS.md` with one line on its scope (plus a line in `~/Projects/misc/README.md` for a new category). Add a category when three or more sessions share a theme none of the existing ones fits, or when the user asks for one.
