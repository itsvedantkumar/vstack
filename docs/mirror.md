# How the mirror works

The real setup lives in `~/.omp`, a few dotfiles and `~/Projects/misc`. `bin/sync` copies it into `omp/`, so nothing under `omp/` is edited here.

| Command | What it does |
|---|---|
| `bin/sync --dry-run` | Builds and scans the copy, prints what would change |
| `bin/sync` | The same, then commits and pushes if something changed |
| `bin/schedule` | Runs it from launchd |

## Schedule

`bin/schedule` installs a launchd job that runs `bin/sync --scheduled` daily at 11:00, or on wake if that was missed. It uses the `PATH` of the shell that ran `bin/schedule`, and syncs when the last sync is at least four days old. A failed scheduled run shows a macOS notification. The log is `~/Library/Logs/vstack-sync.log`. `bin/schedule --remove` stops it.

## What is copied

Only the list at the top of [`bin/sync`](../bin/sync) and the few paths named after it are read. Sessions, memories, databases, sign-ins, caches and backups never are.

- The home path becomes `__HOME__`; `bin/install` turns it back.
- Header and environment values in the tool server settings become `${...}` placeholders.
- Plugins are listed with their versions, not copied.
- The Impeccable skill is left out: `bin/install` installs it from its author's release.

## What stops a leak

Nothing is written if gitleaks, betterleaks, a check for home paths or a check for email addresses finds something.

`bin/sync` also needs `~/.config/vstack/redactions.tsv`, which is never mirrored; an empty file means no rules. Each line is a case-insensitive Perl pattern, with an optional replacement after a tab. A match with a replacement is rewritten. A file that still matches is left out, and a skill is left out as a whole.

## Tests

```sh
tests/run.sh
```

It runs sync and install against a made-up home folder in a temporary directory.

## Context budget

What a session loads before the first prompt is sent again with every request, so its size is watched.

| Command | What it does |
|---|---|
| `bin/context-cost` | Prints the tokens a fresh session starts with (one small model call) |
| `bin/context-cost --check` | Also compares them with `tools/context-budget` |

Going over the budget prints a warning and never fails. The size stays down by loading on demand: tool servers are off until needed, and procedures live in playbooks rather than in the working rules.
