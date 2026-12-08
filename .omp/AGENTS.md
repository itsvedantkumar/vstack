# vstack

Public mirror of the owner's local omp setup plus a few authored skills. Bash only, no build.

## Commands
- Test: `tests/run.sh` (fixture HOME in a temp dir; never touches the real `~/.omp`)
- Lint: `shellcheck bin/* tests/run.sh`
- Preview the mirror: `bin/sync --dry-run`

## Rules
- Direction of truth is local -> repo. Never edit `omp/` by hand; change `~/.omp` and run `bin/sync` (from the main checkout `~/Projects/vstack`, which the launchd agent also uses).
- Never run `bin/install` or `bin/schedule --remove` against the owner's real setup.
- New mirrored paths go in the allowlist at the top of `bin/sync`, with a test in `tests/run.sh`.
- Secret scans (gitleaks, betterleaks, home-path and email checks) must stay blocking.
