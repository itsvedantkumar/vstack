# Ensure dev tooling is on PATH for ALL shells, including non-interactive ones
# (interactive shells also get this via ~/.zshrc; duplicates are harmless).

# mise shims: node, npm globals, go, rust, bun and the other mise tools.
[ -d "$HOME/.local/share/mise/shims" ] && export PATH="$HOME/.local/share/mise/shims:$PATH"
# go install target (outside mise's versioned go dirs, so upgrades keep the binaries).
export PATH="$HOME/go/bin:$PATH"

# User-local binaries (gh, claude, etc.)
export PATH="$HOME/.local/bin:$PATH"

# Agent-runtime shared secrets (Claude Code / Codex / OpenCode)
[ -f "$HOME/.config/agents/secrets.env" ] && . "$HOME/.config/agents/secrets.env"


# Impeccable (design skill, reviewed at 4.13.24): no usage reports, no update checks. Its online library
# of looks (impeccable.style) is on: the owner's decision, 30 December 2026, knowing the risk.
export DO_NOT_TRACK=1 IMPECCABLE_NO_TELEMETRY=1 IMPECCABLE_NO_UPDATE_CHECK=1
