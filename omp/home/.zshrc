	export PATH="$HOME/.local/bin:$PATH"

# GitHub MCP expects this env var; source it from gh's keyring-backed auth.
if [ -z "${GITHUB_PAT_TOKEN:-}" ] && command -v gh >/dev/null 2>&1; then
  export GITHUB_PAT_TOKEN="$(gh auth token 2>/dev/null)"
fi

# ─── power-user shell (added by Claude setup) ─────────────────────────────
export EDITOR=nano
export PAGER=less
export CLICOLOR=1

# History: big, deduped, shared
export HISTSIZE=100000
export SAVEHIST=100000
setopt HIST_IGNORE_ALL_DUPS HIST_REDUCE_BLANKS INC_APPEND_HISTORY SHARE_HISTORY
setopt AUTO_CD INTERACTIVE_COMMENTS

# mise (polyglot tool manager): node, go, rust, bun and CLIs, see ~/.config/mise/config.toml
command -v mise >/dev/null 2>&1 && eval "$(mise activate zsh)"

# Modern CLI replacements + shortcuts
if command -v eza >/dev/null 2>&1; then
  alias ls='eza --group-directories-first'
  alias ll='eza -la --group-directories-first --git --icons=auto'
  alias la='eza -a --group-directories-first'
  alias lt='eza --tree --level=2 --git-ignore'
fi
command -v bat >/dev/null 2>&1 && alias cat='bat' && export BAT_THEME="ansi"
command -v lazygit >/dev/null 2>&1 && alias lg='lazygit'
alias g='git'
alias gs='git status -sb'
alias gd='git diff'
alias gl='git lg'
alias ..='cd ..'
alias ...='cd ../..'
alias reload='source ~/.zshrc'
alias ports='lsof -iTCP -sTCP:LISTEN -n -P'
alias myip='ipconfig getifaddr en0 2>/dev/null || echo offline'
alias gcp-models='source "$HOME/.venvs/gcp-models/bin/activate"'

# Interactive helpers
command -v zoxide  >/dev/null 2>&1 && eval "$(zoxide init zsh)"          # `z <dir>` smart cd
command -v direnv  >/dev/null 2>&1 && eval "$(direnv hook zsh)"          # per-project env
command -v fzf     >/dev/null 2>&1 && source <(fzf --zsh) 2>/dev/null    # Ctrl-R / Ctrl-T
command -v starship>/dev/null 2>&1 && eval "$(starship init zsh)"        # prompt (keep last)
# ──────────────────────────────────────────────────────────────────────────
[ -f /opt/homebrew/share/google-cloud-sdk/path.zsh.inc ] && source /opt/homebrew/share/google-cloud-sdk/path.zsh.inc
[ -f /opt/homebrew/share/google-cloud-sdk/completion.zsh.inc ] && source /opt/homebrew/share/google-cloud-sdk/completion.zsh.inc

fpath+=~/.zfunc; autoload -Uz compinit; compinit

zstyle ':completion:*' menu select

# Codex Azure OpenAI key bridge.
[ -f "$HOME/.codex/scripts/azure-openai-env.sh" ] && source "$HOME/.codex/scripts/azure-openai-env.sh"

# bun completions
[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"

# Machine-specific and personal settings (project IDs, account names); not mirrored to vstack.
[ -f "$HOME/.zshrc.local" ] && source "$HOME/.zshrc.local"
