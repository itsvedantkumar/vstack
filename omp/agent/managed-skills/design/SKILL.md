---
name: design
description: "Read before planning anything people look at: \"make it look…\", \"redesign…\", a new page, screen, dashboard, form, email, chart or terminal view, or any visual or layout change. Starts from who it is for, shows 2–3 rendered options for a new screen, designs empty/loading/error states, and checks phone width, keyboard and contrast with screenshots."
---

# Design

## 1. Purpose
- Write down who it is for and its one job: what they come to do, in one sentence. Everything on the screen serves that job; cut what does not.
- Look at what exists (the site's style, components, spacing, colors, fonts) and reuse it. A new screen matches its neighbours.

## 2. Options for a new screen
- For a new screen or a redesign, render 2 or 3 genuinely different options (layout or hierarchy, not just color). Show them to the owner as screenshots in one `ask`, your pick preselected; unanswered takes your pick.
- Small changes to an existing screen skip this step.
- Delegated visual work uses the `designer` model role.

## 3. Every state
- Design and build each state: empty (first use, no data), loading, error (with what to do next), success, too much (long names, 1,000 rows), and logged out where it applies.

## 4. Works for everyone
- Phone width (375 px) and desktop: nothing overflows, overlaps or needs sideways scrolling.
- Keyboard only: every control reachable with Tab, visible focus, Enter and Escape do what people expect.
- Text contrast at least 4.5:1, a label on every input, alt text on images, color never the only signal.
- Terminal views: fit 80 columns and read well in light and dark themes.

## 5. Look at it
- Open the real thing (browser for web, a PTY for a terminal UI) and take screenshots. Judge from the screenshots, not the code.
- Fix what looks off: alignment, spacing, hierarchy, awkward wrapping, anything that draws the eye away from the one job.

## Proof before "done"
- [ ] who it is for and its one job, in the plan
- [ ] for a new screen: the options shown and the pick (or the default taken)
- [ ] screenshots of the empty, loading, error and full states
- [ ] a screenshot at phone width; keyboard and contrast checked
- [ ] final screenshots of the shipped result
