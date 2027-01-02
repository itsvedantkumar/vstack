# Extensions

Eight additions to omp, in [`omp/agent/extensions/`](../omp/agent/extensions).

| Extension | What it does |
|---|---|
| `plan-goal` | Turns an approved plan into the session's goal |
| `project-root` | Starts sessions that have no project outside plan mode, so they can hand the work to one |
| `close-session` | Files a finished session under its project and closes its tab; asks after an hour idle |
| `todo-guard` | Refuses to close a session while to-do items are open; brings the list back after a long conversation is compacted |
| `weekly-quota` | Shows the account's weekly Claude quota in the status line |
| `setup-health` | Warns at the start when `setup-doctor` failed or has not run for eight days |
| `attention-sound` | Plays a sound when a session needs you |
| `voice` | Learns how you write, for drafts in your name |

## Attention sound

On macOS, a session plays a sound when its turn is over, a question or plan is waiting, a tool needs approval, or a `/loop` finished. It is silent after you press Esc, in sub-agents and in `omp -p` runs, and plays at most once every 10 seconds per session.

- **Default:** a phrase spoken by macOS `say`, made on first use. No audio ships in this repository.
- **Your own sound:** put a file that `afplay` can play in `~/.omp/agent/sounds/` as `attention.<ext>`; the newest one is used. Or set `OMP_ATTENTION_SOUND` to a file anywhere, which wins.
- **Mute:** `export OMP_ATTENTION_SOUND=0`.

If a file cannot play, that session shows one warning and stays silent.

## Voice

`voice` keeps a profile of how you write. It learns from your omp prompts, posts in folders you list, and GitHub comments you wrote before a date you set. Text that looks like a password or key is dropped before it is stored or sent to the model. It counts typed, erased and pasted characters in the omp prompt box; it does not store the keys.

Everything stays in `~/.omp/voice/`, readable by you only and never mirrored. To set it up, create `~/.omp/voice/config.json`:

```json
{
  "name": "Your Name",
  "site_dirs": ["~/site/content/posts"],
  "github_login": "you",
  "github_until": "2026-01-01"
}
```

| Command | What it does |
|---|---|
| `voice refresh` | Learns from what is new |
| `voice schedule` | Refreshes weekly from Sunday 20:00, at the first hour the Mac is awake and online |
| `voice show` | Prints the profile |
| `voice status` | Shows the profile, versions, samples and schedule |
| `voice note "<change>"` | Adds a correction for the next refresh |
| `voice rollback` | Goes back to the previous version |

The log is `~/Library/Logs/voice.log`.
