# The following lines were added by Docker Desktop to add commands to your PATH.
export PATH="$PATH:__HOME__/.docker/bin"
# End of Docker Desktop section.

eval "$(/opt/homebrew/bin/brew shellenv zsh)"

PATH="$HOME/.local/bin:$PATH"
export PATH

# mise-managed tool shims (so non-interactive shells / Claude Code Bash see bun, go, etc.)
[ -d "$HOME/.local/share/mise/shims" ] && PATH="$HOME/.local/share/mise/shims:$PATH"
export PATH

[ -d "/opt/homebrew/share/google-cloud-sdk/bin" ] && PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
export PATH

