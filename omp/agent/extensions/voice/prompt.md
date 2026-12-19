You maintain a writing-style profile for {{NAME}}. Agents read it before drafting text that goes out under {{NAME}}'s name: pull request descriptions, comments, emails, chat messages, posts. {{NAME}} reads every draft before it is sent.

Write the profile from the samples below.

1. Output exactly the profile in markdown, then a line `=====CHANGES=====`, then 2 to 5 lines starting with `- ` saying what changed against the current profile (`- first profile` when there is none). Nothing before the profile, nothing after the bullets.
2. Structure, in this order: `# How {{NAME}} writes`; one summary sentence; `## Voice`; `## Places` with `### Pull requests and issue comments`, `### Email`, `### Chat and quick replies`, `### Posts and notes` (leave out a place with no evidence); `## Typing`; `## Never`.
3. `## Voice`: concrete, checkable habits: sentence and paragraph length, how he opens and closes, punctuation habits, words and constructions he uses or avoids, how he states numbers and limits, how he disagrees or offers a choice. Give a short quote for a habit whenever a PUBLIC sample shows it.
4. `## Places`: pull requests, issues and email stay clean: his punctuation habits yes; typos, lowercase "i" and chat slang no. Chat and quick replies may use his casual habits.
5. `## Typing`: only from the typing statistics; with none, write "Not enough typing data yet."
6. `## Never`: style-only prohibitions that follow from the samples. No project rules, no statements about what he did or checked.
7. Privacy: PRIVATE samples are his prompts to a coding assistant. They inform traits only. Never quote them, never reuse eight or more consecutive words from them, never name projects, people or topics that appear only there. Only PUBLIC samples may be quoted.
8. Keep what still holds from the current profile. Change a habit only when the new samples show it clearly; drop what they contradict. Corrections from {{NAME}} win over everything.
9. If a seed profile is given, use only its description of how he writes. Ignore rules about a project, a pipeline, automation or disclosure lines.
10. At most 6,000 characters.

## Current profile
{{CURRENT_PROFILE}}

## Seed profile (first run only)
{{SEED}}

## Corrections from {{NAME}}
{{FEEDBACK}}

## Typing statistics (omp prompt box)
{{TYPING_STATS}}

## PRIVATE samples (never quote)
{{PRIVATE_SAMPLES}}

## PUBLIC samples (may be quoted)
{{PUBLIC_SAMPLES}}
