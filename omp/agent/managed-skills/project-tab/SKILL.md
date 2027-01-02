---
name: project-tab
description: "When the user brings up a different project than the current session's, hand it off: write a brief, then open (or reuse) a dedicated Ghostty tab running omp in that project's folder and start it on the brief. Keeps one project per session."
---

# One project per session: hand off to a project tab

Use when a request belongs to a different project or repo than this session's. The user doesn't want to manage this; do it for them, then say one line about it ("Started <project> in its own tab").

## 1. Write the brief
The brief carries the request, not a plan. The receiving session owns the project and does the one round of research and the one plan; research done here is repeated there and goes stale. Decided 2026-12-14 after a handoff was planned twice.
- Path: `~/.omp/agent/handoffs/<project>-<YYYY-MM-DD>.md` (`mkdir -p` first).
- Contents:
  - the user's request, verbatim plus clarifications;
  - hard constraints they stated;
  - pointers to where to look (folder, repo, URLs, files or docs the user named);
  - facts that exist only in this session's conversation and nowhere the new session can look them up (paste them);
  - the target folder or repo;
  - what "done" means, in the user's terms.
- Not in the brief: no reading of the other project's code, no defaults, plans, checks or risk lists. Questions the user still has to answer go in as open questions, not as assumed answers.
- The brief is self-contained. Never point at this session's transcript.

## 2. Hand it to the project's session (macOS Ghostty, `omp-tab`)
- The prompt: `Read ~/.omp/agent/handoffs/<file>.md and execute it end to end.`
- Read `agent://peers?all&json`. If an entry's `cwd` is the project dir, `write` the prompt to `agent://<pid>`. It arrives when that session is idle and never answers a question it has open. Report "sent to the running <project> session".
- Otherwise run `omp-tab <project dir> '<prompt>'`. It opens a new tab there, starts omp on the prompt and waits until omp is up (`opened tab N`). Focus stays on this tab. Report the tab number.
- V away (overnight, or he said to just work) and the brief settles every decision he cares about: start it with `omp-tab --plan-yolo --plan-yolo-into=@task <project dir> '<prompt>'`. It plans, approves its own plan and builds with the task model. A plain `omp-tab` session waits at plan approval until V is back. Say in the brief that V can't be asked.
- Never type into another session's tab: a session waiting on a question takes typed text as its answer.
- Exit 3: the tab opened but omp was not confirmed; tell the user to look at that tab before anything starts another session. Any other non-zero exit means nothing was handed off: give the user the command to run themselves, `cd <project dir> && omp '<prompt>'`. Do not drive the screen instead.

## 3. Back to work
Continue this session's own project. Don't do the other project's work here, and don't install or modify that project's tooling from this session.

## Project folders
Repos live under `~/Projects/<name>`. Work with no repo goes to `~/Projects/misc/<category>`: `setup` (omp, shell, machine), `research` (questions, evaluations), `ops` (live accounts and infra without a repo), `github` (GitHub account/profile admin), `scratch` (anything else); `~/Projects/misc/README.md` is the current list. A repo with no local checkout yet: clone it into `~/Projects/<name>` first. In a repo V does not own, read its `.omp/`, `.mcp.json` and instruction files and ask him before starting omp there, never unattended: omp runs the code they name.

Create the target folder yourself, never ask: `mkdir -p` it, and for a new project or new misc category add `.omp/AGENTS.md` with one line on its scope (plus a line in `~/Projects/misc/README.md` for a new category). Add a category when three or more sessions share a theme none of the existing ones fits, or when the user asks for one.
