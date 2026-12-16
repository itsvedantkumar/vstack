---
name: design
description: "Read before planning anything people look at: \"make it look…\", \"redesign…\", a new page, screen, dashboard, form, email, chart or terminal view, or any visual or layout change. Starts from who it is for, shows 2–3 rendered options for a new screen or new visible element, designs empty/loading/error states, and checks phone width in the iPhone engine, keyboard and contrast with screenshots."
---

# Design

## 1. Purpose
- Write down who it is for and its one job: what they come to do, in one sentence. Everything on the screen serves that job; cut what does not. Labels, metadata and actions that do not serve it are clutter: leave them out or hide them until asked for.
- Look at what exists (the site's style, components, spacing, colors, fonts) and reuse it. A new screen matches its neighbours.

## 2. Options before building
- For a new screen, a redesign, or a new visible element on an existing screen (a new kind of row, media, a new panel), render 2 or 3 genuinely different options (layout or hierarchy, not just color). A static HTML mock is enough. Show them to the owner as screenshots in one `ask`, your pick preselected; unanswered takes your pick.
- Only pure fixes to an existing layout skip this step.
- Delegated visual work uses the `designer` model role.

## 3. Every state and every shape of content
- Design and build each state: empty (first use, no data), loading, error (with what to do next), success, too much (long names, 1,000 rows), and logged out where it applies.
- Render every shape the content can take, not just the test fixture: text only, media only, text and media, one item and many, short and long. A layout judged on one shape is not judged.

## 4. Works for everyone
- Phone width (375–393 px) and desktop: nothing overflows, overlaps or needs sideways scrolling.
- Hierarchy: headings are visibly larger or heavier than the body text they head; metadata is smaller and quieter than content.
- Keyboard only: every control reachable with Tab, visible focus, Enter and Escape do what people expect. Touch targets at least 44 px.
- Text contrast at least 4.5:1, a label on every input, alt text on images, color never the only signal.
- Terminal views: fit 80 columns and read well in light and dark themes.

## 5. Look at it, in the engine the owner uses
- Open the real thing (browser for web, a PTY for a terminal UI) and take screenshots. Judge from the screenshots, not the code.
- Web: screenshot in WebKit (the iPhone's engine, every iOS browser uses it) as well as Chrome, at phone width. Playwright: `npx playwright-core install webkit`. If the real page cannot run in WebKit (for example a test needs Chrome-only tooling), serialize the rendered DOM plus its stylesheets to static HTML and load that in WebKit.
- Avoid layout that engines disagree on: cross-column baseline alignment around images and buttons is one; prefer explicit line heights.
- Fix what looks off: alignment, spacing, hierarchy, awkward wrapping, anything that draws the eye away from the one job.

## Proof before "done"
- [ ] who it is for and its one job, in the plan
- [ ] for a new screen or new visible element: the options shown and the pick (or the default taken)
- [ ] screenshots of the empty, loading, error and full states, and of every content shape
- [ ] a phone-width screenshot in WebKit and in Chrome; keyboard and contrast checked
- [ ] final screenshots of the shipped result
