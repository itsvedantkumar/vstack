# Third-party material

## Copied or adapted (notices in `LICENSES/`)

| File | Source | License |
|---|---|---|
| `omp/agent/skills/cloudflare-security-audit/` | [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) @ `c1c8a8c` (frontmatter name changed) | MIT, `LICENSE` in that folder |
| `skills/grill-me/` | [mattpocock/skills](https://github.com/mattpocock/skills) `grill-me`, rewritten for omp | MIT, `LICENSES/MIT-upstream.txt` |
| `skills/delegate/` | brief template and report format from pstack's `swarm` skill (cursor/plugins), rewritten for omp's `task` and `agent://` messaging | MIT, `LICENSES/MIT-upstream.txt` |
| `skills/blast-radius/` | [cursor/plugins pstack](https://github.com/cursor/plugins/tree/main/pstack) `blast-radius`, rewritten for omp | MIT, `LICENSES/MIT-upstream.txt` |

## Installed, not vendored (`omp/plugins.json`)

| Plugin | Marketplace | License |
|---|---|---|
| `security-audit` | `cdmx-security` = [cdmx-in/security-review](https://github.com/cdmx-in/security-review) | MIT |
| `fp-check`, `sharp-edges`, `differential-review`, `supply-chain-risk-auditor`, `static-analysis`, `insecure-defaults`, `vulnerability-triage-brocards` | `trailofbits` = [trailofbits/skills](https://github.com/trailofbits/skills) | CC BY-SA 4.0 |
| `omp-model-profile` | npm | see package |

## Referenced, not copied

- [garrytan/gstack](https://github.com/garrytan/gstack): small default surface, opt-in packs; its own evals argue against heavy process skills.
- [obra/superpowers](https://github.com/obra/superpowers): `systematic-debugging`, `verification-before-completion` (already covered by `AGENTS.md`/`RULES.md`).
- [anthropics/skills](https://github.com/anthropics/skills): `skill-creator`, `frontend-design`.
- [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills): a11y and web-performance reviewer agents.
