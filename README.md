# vstack

My personal setup for [omp (oh-my-pi)](https://github.com/can1357/oh-my-pi): standing guidelines, settings, skills and plugin list.

**This repo is mirrored from my local setup every 4 days** by `bin/sync`, run by a launchd agent on my machine. The local setup is the source of truth; `omp/` is never edited by hand. Each sync is secret-scanned and only pushed when something changed.

## Contents

| Path | What | Source |
|---|---|---|
| `omp/agent/AGENTS.md` | Standing guidelines for the main agent | mirrored |
| `omp/agent/RULES.md`, `omp/agent/rules/` | Hard rules (also reach subagents) | mirrored |
| `omp/agent/config.yml` | Settings: model roles, guardrails, status line | mirrored |
| `omp/agent/WATCHDOG.yml` | Advisor reviewers | mirrored |
| `omp/agent/mcp.json` | MCP servers (GitHub, Vercel, Cloudflare API and docs, Context7), credentials templated out | mirrored |
| `omp/agent/extensions/` | `plan-goal.ts`: an approved plan becomes a goal | mirrored |
| `omp/agent/managed-skills/`, `omp/agent/skills/` | `security-gate`, `project-tab`, `omp-config-guardrails`, `cloudflare-security-audit` | mirrored |
| `omp/plugins.json` | Marketplaces and plugins with pinned versions (installed, not vendored) | mirrored |
| `skills/` | `delegate`, `grill-me`, `blast-radius` | this repo |
| `templates/project/` | Per-repo `AGENTS.md` template and cross-project conventions | this repo |
| `templates/misc/` | `~/Projects/misc/<category>` layout for work that has no repo | this repo |

## Install on a new machine

```sh
gh repo clone itsvedantkumar/vstack ~/Projects/vstack
cd ~/Projects/vstack
bin/install --dry-run   # shows every file it would create or replace
bin/install
```

- Idempotent: identical files are skipped, so a second run changes nothing.
- Never overwrites silently: a differing existing file is copied to `<file>.vstack-bak-<timestamp>` first. Nothing is deleted.
- Plugins are installed as `name@marketplace` only (a bare name can resolve to an npm lookalike). Version drift is reported, not forced.
- After installing: sign in to MCP servers (`/mcp`). Every credential in `mcp.json` is a `${SERVER_KEY}` placeholder that omp expands from the environment, e.g. `export GITHUB_AUTHORIZATION="Bearer $(gh auth token)"`, or replace it with an `!command`.

## Mirror

- `bin/sync --dry-run`: build the mirror in a temp dir, scan it, print what would change.
- `bin/sync`: same, then commit and push `omp/` when it changed (repo must be clean, on `main`).
- `bin/schedule`: install the launchd agent for the clone it is run from. It runs `bin/sync --scheduled` daily at 11:00 (a missed run, e.g. while asleep, runs on wake), which syncs only when the last successful sync is 4+ days old. `bin/schedule --remove` removes it. Log: `~/Library/Logs/vstack-sync.log`. I run it from a dedicated clone (`~/.local/share/vstack-sync`) so sync never touches a checkout I'm working in.

Only an explicit allowlist is read (see the top of `bin/sync`). Sessions, memories, databases, auth, caches and backups are never read. The home path is replaced by `__HOME__`, skill provenance is stripped, MCP credentials become placeholders, and the sync refuses to write anything if gitleaks, betterleaks, a home-path check or an email check hits.

## What was dropped

The previous vstack was a Claude Code bundle (routing hooks, a 66-check stop gate with a mutation harness, Conductor tooling, three install lanes). Its own measurements showed forced routing cost 3.6–4.4x more with no measured gain, and omp ships subagents, agent-to-agent messaging, a browser, memory, and plan/goal modes natively. Only what omp lacks was kept: the three skills in `skills/`. The history is in git.

Candidates considered and not ported:
- `interrogate` (parallel diff reviewers): omp's `reviewer` and `security-reviewer` agents plus the advisor's final review already do it; `delegate` covers fanning them out.
- `show-me-your-work` (decision log for unattended runs): omp session transcripts, `history://` and the plan/goal files already record decisions; a second log would drift.
- `reflect`: omp's `learn` and `manage_skill` do this natively.
- `unslop` / `technical-writing`: the tone rules in `AGENTS.md` cover it, and the best-known `unslop` is CC BY 4.0.
- `test-driven-development`: `RULES.md` already requires a failing test for every fix, and it reaches subagents.
- UI skills (`impeccable` and similar): install from a marketplace when doing UI work rather than carrying them always.

## Tests

```sh
tests/run.sh
```

Runs sync and install against a fixture `~/.omp` in a temp dir: redaction, the scanner refusal, the allowlist, idempotent install, backups, and plugin install commands.

## License

MIT. Third-party material: see `THIRD_PARTY.md`.
