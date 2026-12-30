---
description: Read the matching playbooks before proposing a plan
condition: '(?:^\s*|"command"\s*:\s*"\s*|(?:&&|\|\||;|\bthen|\bdo|\belse)\s*)propose\s+[A-Za-z0-9][A-Za-z0-9_-]*(?=\s*(?:"|$|;|&|\||\\n|\bfi\b|\bdone\b))'
scope: "tool:bash"
agents: ["main"]
interruptMode: always
repeatMode: after-gap
---
Before proposing: if this plan changes anything, `read skill://<name>` now for every matching playbook you have not read in this session (`build` for any feature or change however small, `debug`, `design`, `repo`, `structure`, `speed`, `ship`, `security-gate`), fold the proof each demands into the plan's checks, then propose again. If you already read every matching one, propose again unchanged.
