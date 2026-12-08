# vstack

Public mirror of the owner's local omp setup (`omp/`), plus the scripts that sync and install it. Bash only, no build.

## Commands
- Test: `tests/run.sh` (fixture HOME in a temp dir; never touches the real `~/.omp`)
- Lint: `shellcheck bin/* tests/run.sh`
- Preview the mirror: `bin/sync --dry-run`

## Rules
- Direction of truth is local -> repo. Never edit `omp/` by hand; change `~/.omp` (or `~/Projects/misc`) and let `bin/sync` mirror it. The launchd agent runs from its own clone, `~/.local/share/vstack-mirror` (kept on `main`, used by nothing else); `~/Projects/vstack` is the dev checkout.
- Never run `bin/install` or `bin/schedule --remove` against the owner's real setup.
- New mirrored paths go in the allowlist at the top of `bin/sync`, with a test in `tests/run.sh`.
- Secret scans (gitleaks, betterleaks, home-path and email checks) must stay blocking.
