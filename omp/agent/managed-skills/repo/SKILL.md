---
name: repo
description: "Read before creating, publishing or open-sourcing a repository, or when its public page is the job (not a README line that follows a code change): \"put this on GitHub\", \"make a repo for…\", \"the README is bad\", \"make the repo look professional\", a description, topics or licence."
---

# Repo

A stranger gives a repository a few seconds. In that time the page has to say what this is, show it, and be believed. The usual failure is a wall of text, a feature list in adjectives and settings nobody filled in.

## 1. What kind it is
Decide first, because it sets the page and is passed to the checker as `--kind`:
- **app**: a product people use or deploy
- **tool**: a library, command or package people install
- **config**: dotfiles, a personal setup, a study, a collection

## 2. Only what is true
- Run every command the page shows, on a clean copy. Open every link.
- No invented users, numbers, quotes or praise. Describe what the code does today, not what is planned.
- A "What it leaves out" line saves the wrong reader's time and makes the rest believable.
- Read the code before describing it, and update the page in the same change that alters what it says.

## 3. The page
- Start from `skill://repo/templates/<kind>.md`. The first screen holds the name, one sentence that says what it is and for whom, and something to look at.
- Pictures are real screenshots of the running product, filled with made-up data, in `docs/images/`, each with alt text that says what it shows. Take them again when the screen changes.
- A diagram is an image file: GitHub's phone app shows Mermaid as code.
- Order by what a visitor needs next: what it is, see it, try it, use it, details. Anything longer than a screen that most visitors do not need moves to `docs/` and is linked.
- Shortening a page: list each removed part with its new place, and search the other documents for sentences about the old page.
- Plain words. No emoji headings, no "blazing fast", no section that exists only because other READMEs have it.

## 4. Around the page
- **Description:** the README's one sentence, at most 120 characters. **Topics:** 4 to 12 that people search for. **Website:** the demo or docs address.
- **Social preview:** 1280×640, made from the hero picture, readable when small. It is what a shared link shows. GitHub has no API for it: check at the start that `browser.open({ app: "relay" })` reaches the owner's browser, then `uploadFile("#repo-image-file-input", <png or jpg>)` on `/settings`; it saves at once, and `gh repo view --json usesCustomOpenGraphImage` confirms it. No signed-in browser: leave the picture in the repo and give the owner the click path (Settings, General, Social preview).
- **Release:** a first tagged one, with notes on what a user gets.
- **Files:** LICENSE always. SECURITY.md and CONTRIBUTING.md for apps and tools, each saying something specific to this repo: where to report, how to run the checks.
- **Root:** short: GitHub shows the file list above the README, so every root entry pushes the page down, and the description is often all a visitor sees without scrolling. Configuration goes where the tools allow, long documents in `docs/`, community files in `.github/` unless something already links them in the root.
- **`AGENTS.md`** in the root with the build, test and run commands, so an agent can work in it at once. A repository that already has `.omp/AGENTS.md` keeps that one, no second file.
- **The sidebar** is part of the page: old releases or packages from an earlier life are named in the report.

## 5. Public text
- Nothing about the owner's private tooling, other projects, home paths, or who is behind him. Check pictures and git history too, not only the README, and compare with `gh repo list --visibility private`: no private repository's name appears. Secrets are scanned over the whole history before a repository is first pushed or made public.
- The README is the project's voice: it is not signed and does not say "I". Text under the owner's own name follows `voice`.
- A badge only when its source works and the reader needs it; three at most. A private repository has none: they cannot be read.
- Creating a repository: private, unless the owner said public. Making it public is his decision each time.

## 6. The owner picks
A new repository or a rewritten page: show 2 or 3 rendered versions of its first two screens in one `ask`, really different in structure, your pick preselected. Without an answer, or where `ask` does not exist, take your pick and record it. Small edits skip this.

## 7. Look at the real page
Screenshots at 1440 and 390 px, in Chrome and WebKit, light and dark, from GitHub itself once it is pushed. Look for: pictures that vanish on a dark page, tables that scroll sideways on a phone, a first screen that is all badges, comments behind commands cut off on a phone (use a table), text that wraps badly in the About box. For some minutes after a push GitHub may still show the old page: confirm the new text is there before judging. The checker follows only the README's links; open the ones in `docs/` yourself.

## 8. Proof before "done"
Copy this list into the plan and give each line its evidence:
- [ ] the kind, and every command on the page run on a clean copy
- [ ] `node <this folder>/repo-check.mjs <repo> --kind <kind> --remote owner/name --online` prints `ok`, and was seen failing once on this repository (before the fix, or on a deliberate fault). Not pushed yet: the same without `--remote`, and the settings to apply listed in the report
- [ ] the versions shown and the pick, or the default taken
- [ ] screenshots of the real page at both widths, light and dark
- [ ] before a first push or going public: the secret scan over the whole history, with no finding

`repo-check.mjs` lies beside this file. A rule that is wrong for one repository is argued in the report, never switched off.
