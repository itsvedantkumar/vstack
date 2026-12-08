# Project conventions

Applies to every repo under `~/Projects`. Repo-specific rules go in that repo's `.omp/AGENTS.md` (start from `AGENTS.md` here).

## Layout
- One repo per folder: `~/Projects/<repo>`. Worktrees beside it: `~/Projects/<repo>-wt` (or `<repo>-wt-<topic>` when there are several).
- Work with no repo: `~/Projects/misc/<category>` (see `../misc/README.md`).
- Repo root holds `README.md`, `LICENSE`, the manifest, and `.omp/AGENTS.md`. Source in `src/`, tests beside the code or in `tests/`, scripts in `bin/` or `scripts/`.

## Format
- Use the formatter the ecosystem expects and commit its config: Biome or Prettier for TS/JS, `ruff format` for Python, `gofmt`, `rustfmt`, `shfmt` (tabs) plus `shellcheck` for shell.
- The repo's own `check` script (or equivalent) runs typecheck, lint and tests; CI and agents run that one command.

## Git
- Branch per change, worktree per branch, small commits with imperative subjects, PR, merge when checks pass.
- No secrets in the tree: `.env*` ignored, a committed `.env.example` with empty values, `gitleaks` clean before pushing a public repo.

## Docs
- README: what it is, how to run it, how to deploy it. Nothing aspirational.
- Record decisions that would surprise a reader in `.omp/AGENTS.md` or a short `docs/decisions/NNN-title.md`.
