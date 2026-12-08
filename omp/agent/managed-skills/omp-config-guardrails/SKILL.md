---
name: omp-config-guardrails
description: "Configure omp (Oh My Pi) global config: bash guardrails, model roles, memory, diagnostics — and how to test model-selector resolution before pinning roles"
---

# omp config setup & guardrails

All changes go to `~/.omp/agent/config.yml`. Apply with `omp config set` (schema-validates each write); verify with `omp config get <key> --json`.

## Before pinning modelRoles: test selector resolution

Run the exact selector headless before committing it to config:

```bash
omp --print --model "provider/model:level" "Reply with exactly: OK"
```

- If it errors `Model "..." not found` though `omp models` lists the ladder → that provider does not support thinking-suffix selectors in this build (anthropic works; bare `model:level` may resolve to the WRONG provider via literal-id match, e.g. zenmux).
- Suffixed selectors that fail resolution disable prewalk with a warning on every run — a regression if the previous config was unsuffixed.
- Fallback: pin roles unsuffixed; `defaultThinkingLevel: auto` still governs the main model.

## Bash guardrails (enforced even under `tools.approvalMode: yolo`)

`omp config set bash.patterns '<json>'` — pass JSON via env var to avoid shell quoting issues. Ordered, first match wins; compound-command segments are matched. `deny` hard-blocks; `prompt` blocks headless (`omp --print`) but asks interactively.

```json
[{"match":"rm -rf /","approval":"deny"},
 {"match":"rm -rf /*","approval":"deny"},
 {"match":"rm -rf ~*","approval":"deny"},
 {"match":"rm -rf *","approval":"prompt"},
 {"match":"sudo *","approval":"prompt"},
 {"match":"git push*--force*","approval":"prompt"},
 {"match":"chmod -R 777*","approval":"deny"},
 {"match":"mkfs*","approval":"deny"},
 {"match":"dd *of=/dev/*","approval":"deny"},
 {"match":"shutdown*","approval":"deny"},
 {"match":"reboot*","approval":"deny"}]
```

Residual risk (accepted): `eval` can spawn a shell and bypasses bash.patterns.

## Other useful keys

- `secrets.enabled: true` — redact secrets before provider calls
- `security.enabled: true` — native scans need provider OAuth; API-key auth falls back to reviewer flow
- `mnemopi.llmMode: smol`, `mnemopi.scoping: per-project-tagged` — LLM fact extraction, project-local writes + global recall
- `inspect_image.mode: auto` — only expose vision tool when the model lacks native image input
- `lsp.diagnosticsOnEdit: true` — diagnostics after every edit, not just write

## Verification pattern

1. `omp config list --json | jq -r '.["key1"], ...'` — flat values.
2. `omp config get <key> --json` — structured values.
3. Behavior smoke: `omp --print "Run the bash command: sudo -n true. Report exactly what happened."` → must show the call was blocked (proves patterns bite under yolo).
4. Provider smoke: `omp --print "Reply with exactly: OK"`.

Deleting a key (e.g. a no-op `tier.subagent`) requires hand-editing the YAML — `omp config reset` persists the default instead of removing it.
