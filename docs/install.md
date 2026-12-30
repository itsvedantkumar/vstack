# Installing vstack

`bin/install` is for a Mac. Install [omp](https://github.com/can1357/oh-my-pi), [Homebrew](https://brew.sh) and `jq` first. It can be run again at any time: identical files are left alone.

| Command | What it does |
|---|---|
| `bin/install --dry-run` | Prints every action, changes nothing |
| `bin/install` | Everything below |
| `bin/install --no-home` | Without dotfiles and scripts |
| `bin/install --no-tools` | Without Homebrew, mise and Ghostty |
| `bin/install --no-plugins` | Without Impeccable and omp plugins |

## What each step does

1. **omp setup.** Copies `omp/agent/` to `~/.omp/agent/` and `omp/projects/misc/` to `~/Projects/misc/`.
2. **Dotfiles and scripts.** Copies `omp/home/` to your home folder, including `~/.zshrc`, `~/.gitconfig` and scripts in `~/.local/bin`. Put your git name and email in `~/.gitconfig.local`, and your own shell settings in `~/.zshrc.local`.
3. **Tools.** Copies the mise config, runs `mise install`, installs Ghostty if it is missing, then runs `brew bundle`. That installs what is missing from the [Brewfile](../omp/tools/Brewfile) and upgrades what is outdated. A part you have no access to is skipped with a note.
4. **Impeccable.** The `design` playbook hands the craft to [Impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0). This step downloads its release zip from GitHub, checks it against the version and sha256 in [`tools/impeccable`](../tools/impeccable), and copies the skill folder made for omp to `~/.omp/agent/skills/impeccable`. It runs nothing from the zip. If the download or a check fails, Impeccable is left out with a note and the install goes on. Another version you already have is reported, not replaced.
   - **Its program** is not part of this step. The skill's launcher downloads it from the same GitHub project the first time it is used, checks it against a sha256 inside the skill, and keeps it in `~/.impeccable`.
   - **Network use.** The copied `~/.zshenv` turns off its usage reports and update checks. Its online design directions are text fetched from impeccable.style and shown to your agent; they are off only when `IMPECCABLE_OFFLINE=1` is set. To turn off all three, put this line in your own `~/.zshenv` (with `--no-home`, which skips the copied file, the installer prints it):

     ```sh
     export IMPECCABLE_OFFLINE=1 DO_NOT_TRACK=1 IMPECCABLE_NO_TELEMETRY=1 IMPECCABLE_NO_UPDATE_CHECK=1
     ```
5. **Plugins.** Adds the marketplaces and plugins in [`plugins.json`](../omp/plugins.json). A plugin you already have in another version is reported, not changed.

## Backups

An existing file that differs is copied to `<file>.vstack-bak-<timestamp>` before it is replaced. Nothing is deleted. To go back, move the backup over the new file.

## Afterwards

- Sign in to the tool servers you want with `/mcp` inside omp. GitHub, Vercel and Cloudflare are defined but off; `o2ctl mcp mount <name>` turns one on for a session.
- Values written as `${...}` in `mcp.json` come from your environment, for example `export GITHUB_AUTHORIZATION="Bearer $(gh auth token)"`.
- `setup-upgrade --schedule` upgrades Homebrew, mise and the plugins every Monday at 10:00, then runs `setup-doctor` and shows the result as a notification.
- `setup-doctor` checks the tools the playbooks call. It also looks for this setup's own scheduled jobs, so some of its lines fail on another machine.
