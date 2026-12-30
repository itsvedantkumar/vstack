# vstack

A working setup for the [omp](https://github.com/can1357/oh-my-pi) coding agent on a Mac: rules, playbooks, settings, tools and dotfiles. It is a copy of a setup in daily use, refreshed every four days.

> [!IMPORTANT]
> Review it before installing. It replaces files, including `~/.zshrc` and `~/.gitconfig`, and keeps a backup of each beside it as `<file>.vstack-bak-<timestamp>`. These files steer an agent that can run commands.

## Install

You need a Mac with omp, [Homebrew](https://brew.sh) and `jq`.

```sh
git clone https://github.com/itsvedantkumar/vstack.git
cd vstack

# list everything it would do
bin/install --dry-run

# install
bin/install
```

To leave your dotfiles and tools alone, use `bin/install --no-tools --no-home`. [Every step and option](docs/install.md).

## What's in it

| Part | What it holds |
|---|---|
| [Working rules](omp/agent/AGENTS.md) | How the agent plans, delegates, checks and reports, with [hard rules](omp/agent/RULES.md) and [rules read on demand](omp/agent/rules) |
| Playbooks for building | [`build`](omp/agent/managed-skills/build/SKILL.md), [`debug`](omp/agent/managed-skills/debug/SKILL.md), [`design`](omp/agent/managed-skills/design/SKILL.md), [`structure`](omp/agent/managed-skills/structure/SKILL.md), [`speed`](omp/agent/managed-skills/speed/SKILL.md), [`ship`](omp/agent/managed-skills/ship/SKILL.md), [`repo`](omp/agent/managed-skills/repo/SKILL.md) |
| Playbooks for safety | [`security-gate`](omp/agent/managed-skills/security-gate/SKILL.md), [`cloudflare-security-audit`](omp/agent/skills/cloudflare-security-audit/SKILL.md), [`blast-radius`](omp/agent/skills/blast-radius/SKILL.md) |
| Playbooks for working together | [`grill-me`](omp/agent/skills/grill-me/SKILL.md), [`project-tab`](omp/agent/managed-skills/project-tab/SKILL.md), [`voice`](omp/agent/managed-skills/voice/SKILL.md), [`omp-config-guardrails`](omp/agent/managed-skills/omp-config-guardrails/SKILL.md) |
| [Settings](omp/agent/config.yml) | A model for each kind of work (Anthropic models only), fallbacks, guardrails |
| [Reviewers](omp/agent/WATCHDOG.yml) | One follows along, one checks the finished run |
| [Tool servers](omp/agent/mcp.json) | Context7 on; GitHub, Vercel and Cloudflare off until a task needs one |
| [Extensions](docs/extensions.md) | Eight small additions to omp |
| [Plugins](omp/plugins.json) | Security skills from two marketplaces, versions listed |
| [Tools](omp/tools) and [dotfiles](omp/home) | Homebrew and mise lists; zsh, git, starship, Ghostty |
| [Folder layout](omp/projects/misc) | Where work without a repository goes |

`design` hands the craft to [Impeccable](https://github.com/pbakaus/impeccable), a skill by Paul Bakaus. It is not copied here: `bin/install` [installs it](docs/install.md#what-each-step-does) at a fixed version.

Passwords, keys and sessions are not copied here, and every sync is scanned for secrets: [how the mirror works](docs/mirror.md).

## How a session runs

<img src="docs/images/session-flow.svg" width="560" alt="How a session runs, in seven steps: you ask, route, plan, you approve, build, check, report. Asking and approving the plan are your turn; the rest is the agent's.">

## License

[MIT](LICENSE). Material from others is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
