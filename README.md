# vstack

My [omp (oh-my-pi)](https://github.com/can1357/oh-my-pi) setup: guidelines, settings, skills, tools and dotfiles.

**This repo is a mirror of my local setup, synced every 4 days** by `bin/sync` from a launchd agent on my machine. Nothing under `omp/` is edited here; the local setup is the source of truth.

## What's in it

| Path (`omp/`) | What |
|---|---|
| `agent/AGENTS.md` | Operating model: session flow, delegation table, quality gates |
| `agent/RULES.md`, `agent/rules/` | Hard rules; these also reach subagents |
| `agent/config.yml` | Model roles and fallbacks, guardrails, status line, plan-on-startup |
| `agent/WATCHDOG.yml` | Advisor reviewers (live and final) |
| `agent/extensions/` | `plan-goal` (approved plan becomes the session goal), `project-root` (routing sessions start outside plan mode), `weekly-quota` (account-wide weekly quota in the status line, same in every session), `setup-health` (warns at session start when `setup-doctor` failed or has not run for 8+ days), `attention-sound` (plays a sound when a session needs you; see [Attention sound](#attention-sound)), `voice` (learns how you write; see [Voice](#voice)). `control-center.ts` is written by `occ install` with this machine's paths and is not mirrored. |
| `agent/skills/`, `agent/managed-skills/` | `security-gate`, `cloudflare-security-audit`, `blast-radius`, `grill-me`, `project-tab`, `omp-config-guardrails` |
| `agent/mcp.json` | MCP servers: Context7 always on; GitHub, Vercel and Cloudflare API defined but off, mounted when a task needs one (`o2ctl mcp mount <name>`). Credentials as `${...}` placeholders |
| `plugins.json` | Marketplaces and plugins with pinned versions (installed, not vendored) |
| `projects/misc/` | `~/Projects/misc/<category>` layout for work with no repo |
| `tools/Brewfile` | Every Homebrew formula and cask, and the cargo and go installs on my machine, grouped by category: security, code quality, testing, languages, cloud, git, data, shell, apps. Categories come from `tools/categories.tsv` at the repo root. |
| `tools/mise.toml` | Runtimes and CLIs managed by mise, grouped the same way: node, go, rust, bun, gh, ripgrep, ... and every global npm CLI (`npm:` backend, so they survive Node upgrades) |
| `home/` | Dotfiles (zsh, git, starship, Ghostty and tmux when present) and my scripts in `~/.local/bin`: `codex-vercel`, `setup-upgrade`, `setup-doctor`, `omp-tab` (starts omp on a prompt in a project folder, in a new Ghostty tab), `voice`. Personal settings stay in `~/.zshrc.local` and `~/.gitconfig.local`, which are never mirrored. |

## Session flow

```mermaid
flowchart LR
  P[prompt] --> R{started in ~/Projects?}
  R -- yes --> H[route: create folder, hand off to a project tab]
  R -- no --> C[plan mode: clarify decisions in rounds]
  H --> C
  C --> PL[plan] --> G[approve: plan pinned as goal]
  G --> B[build via delegated slices] --> V[tests, checks, self-review]
  V --> RV[independent review, security gate] --> S[ship + report]
```

## Install on a new machine

```sh
gh repo clone itsvedantkumar/vstack ~/Projects/vstack && cd ~/Projects/vstack
bin/install --dry-run   # every file it would create or replace
bin/install
```

- Idempotent: identical files are skipped.
- Tools: places the mise config, runs `mise install`, installs Ghostty when `/Applications/Ghostty.app` is missing, sets up the control center, then runs `brew bundle` on the Brewfile, which installs anything missing and upgrades anything outdated. Skip with `--no-tools`.
- Control center (`occ`, a private repository): `bin/control-center` clones it into `~/.local/share/omp-control-center-app` and runs `occ install`, so every omp session started in Ghostty pins it as the first tab. The first such session makes macOS ask once whether Ghostty may be controlled. Without access to the repository the install prints a note and continues. Undo with `bin/control-center --remove`.
- Dotfiles and scripts go to `$HOME`; skip with `--no-home`. Put your git `[user]` in `~/.gitconfig.local`.
- Keep it current: `setup-upgrade --schedule` upgrades Homebrew, mise, global npm, omp plugins and the control center every Monday at 10:00, runs `setup-doctor` (every tool the skills call, ProjectDiscovery's `httpx`, gh auth, Docker, Ghostty 1.4+, the control center, launchd jobs, last vstack sync) and posts a macOS notification with the result.
- A differing existing file is copied to `<file>.vstack-bak-<timestamp>` before it is replaced. Nothing is deleted.
- Plugins install as `name@marketplace` only; version drift is reported, not forced.
- Then sign in to MCP servers (`/mcp`) and provide the `${...}` placeholders in `mcp.json` from your environment, e.g. `export GITHUB_AUTHORIZATION="Bearer $(gh auth token)"`.

## Attention sound

On macOS, every interactive omp session plays a sound when it stops and needs you: the turn is over (answer or error), a question form is on screen, a plan or a tool approval is waiting, or a `/loop` finished. It stays quiet mid-turn, after you press Esc, in subagents and in `omp -p` or scripted runs, and plays at most once per session every 10 seconds.

- Default: "wubba lubba dub dub", spoken by macOS `say` on first use and kept at `~/.omp/agent/sounds/default-voice.m4a`.
- Your own sound: save any file `afplay` plays (mp3, m4a, wav, aiff, ...) in `~/.omp/agent/sounds/` as `attention.<ext>`, e.g. `attention.mp3`. The one added last wins. Or point at a file anywhere: `export OMP_ATTENTION_SOUND=/System/Library/Sounds/Glass.aiff` in `~/.zshrc.local`.
- Mute: `export OMP_ATTENTION_SOUND=0`.
- A file that cannot play shows one warning in that session, which then stays silent.
- A clip dropped in the folder plays from the next sound on, unless `OMP_ATTENTION_SOUND` names a file, which wins; `OMP_ATTENTION_SOUND` applies to sessions started after you set it. No audio ships in this repo: `~/.omp/agent/sounds/` is never mirrored.

## Voice

`voice` learns how you write, so text an agent drafts under your name (pull request descriptions, comments, emails, messages) sounds like you. Agents read the profile through the `voice` skill before drafting; commit messages and docs are left alone.

- It learns from your omp prompts, the posts in the folders you list, and GitHub comments you wrote yourself on other people's repos before a cutoff date. Text that looks like a password, key, code or card number is dropped before it is stored or sent.
- In the omp prompt box it counts how you type (characters typed, erased and pasted) and keeps prompts you typed yourself; pasted, dictated or recalled text is left out.
- The profile and everything it learns from stay in `~/.omp/voice/`, readable by you only and never mirrored.
- Set up: create `~/.omp/voice/config.json`, e.g. `{"name": "Your Name", "site_dirs": ["~/site/content/posts"], "github_login": "you", "github_until": "2026-01-01"}`, then `voice refresh` and `voice schedule` (every Sunday at 20:00; a notification says what changed).
- `voice show` prints the profile, `voice status` summarizes it, `voice note "<what to change>"` corrects the next refresh, `voice rollback` restores the previous version. Log: `~/Library/Logs/voice.log`.

## Mirror mechanics

- `bin/sync --dry-run` builds the mirror in a temp dir, scans it, and prints what would change. `bin/sync` also commits and pushes when something changed.
- `bin/schedule` installs the launchd agent for the clone it runs from: `bin/sync --scheduled` daily at 11:00 (runs on wake if missed), which syncs when the last sync is 4+ days old, with the PATH of the shell that ran `bin/schedule`. A failed scheduled run posts a macOS notification. Log: `~/Library/Logs/vstack-sync.log`.
- Only an allowlist is read (top of `bin/sync`); sessions, memories, databases, auth, caches, handoff briefs and backups never are. The home path becomes `__HOME__`, skill provenance is stripped, MCP credentials become placeholders, and nothing is written if gitleaks, betterleaks, a home-path check or an email check hits.
- Redaction rules: `bin/sync` needs `~/.config/vstack/redactions.tsv` (never mirrored; an empty file means no rules). Each line is `pattern<TAB>replacement` or a bare `pattern`, a case-insensitive Perl regex. Matches with a replacement are rewritten in the mirror; a file that still matches a rule is left out, a skill as a whole.
- `tests/run.sh` runs sync and install against a fixture home in a temp dir.

## Context budget

Everything a session loads before the first prompt (instructions, tool lists, skill catalog) is paid again on every request, so it is watched against a budget. Spend that buys quality is fine; the budget only flags growth so someone decides whether it is worth it.

- `bin/context-cost` prints the input tokens of a fresh session's first request (one small model call). `bin/context-cost --check` also warns when that exceeds `tools/context-budget`; it never fails on size.
- It stays small by loading on demand: MCP servers that are not needed everywhere are off until mounted, the audit skills sit behind `security-gate` (`skills.manualSkills`), and procedures live in skills rather than in `AGENTS.md`.

## License

MIT. Third-party material: `THIRD_PARTY.md`.
