---
name: design
description: "Read before planning anything people look at: \"make it look…\", \"redesign…\", \"it looks unprofessional\", a new page, screen, dashboard, form, email, chart or terminal view, a style guide or shared components, or any visual or layout change. Sets a style guide (tokens, one page frame, shared components) before any screen and a test that fails on drift, shows 2–3 rendered visual styles and layouts to pick from, designs empty/loading/error states, and judges full-size screenshots at phone width in the iPhone engine."
---

# Design

Left alone, the model builds the plainest thing that works: system font, white cards, one accent colour, every page styled by itself. That is what reads as unprofessional. The bar is software a good product team shipped: one deliberate look, picked by the owner, with the same frame and the same parts on every screen. It does not happen unasked: put the line "Make visuals look better." in the plan and in every brief you hand a builder. The model's own guide recommends exactly that wording.

Two files beside this one, read when needed: `skill://design/looks.md` (six complete starting looks, for section 3) and `skill://design/defaults.md` (measurements for type, tables, forms, navigation, phones, dark theme, for sections 2 and 4).

## 1. Purpose
- Write down who it is for and its one job: what they come to do, in one sentence. Everything on the screen serves that job; cut what does not. Labels, metadata and actions that do not serve it are clutter: leave them out or hide them until asked for.
- An app opens on the work itself: no hero, no welcome panel, no text explaining the interface.
- Use the real content. Never invent figures, quotes, customers or claims; made-up sample data is named as such in the report.
- A project that has a style guide (`DESIGN.md`, tokens, shared components): read it first and build only from it. A new screen matches its neighbours.
- Our own project with more than one screen and no style guide: do section 2 before adding a screen or redesigning, with the tokens taken from the look it already has (new looks only when a redesign was asked for). A fix to an existing page matches its neighbours, and the report recommends the style guide. Somebody else's repository keeps its own design.

## 2. The style guide comes before the screens
Once the look is picked (section 3), build these before the other screens, in this order. A single page or a terminal view needs only the tokens.
- **Tokens in one file.** Take the values from the picked look and fill gaps from `skill://design/defaults.md`. Colour by role (page, surface, text, quiet text, border, primary, text on primary, danger, success, warning, focus ring), one or two typefaces, a type scale of five or six sizes, a spacing scale on a 4 px base, two or three corner radii, one way of showing depth (borders or shadows, not both), and the page widths. No other file names a colour, a size or a width.
- **One page frame.** A single shell component owns the navigation, the content column's width and the page padding. Every screen sits inside it; no screen sets its own width. Mark its parts `data-frame="nav"`, `data-frame="content"` (the column each page fills, the only part whose height may differ) and so on. Sign-in may use a second, simpler shell.
- **Shared components.** Button, input, select, table, card, badge, dialog, page header, empty state, each with all its states. Start from a proven kit, not hand-written CSS (React: shadcn/ui on Tailwind, with the base it installs by default; elsewhere the stack's established equivalent), and restyle it through the tokens. Screens only compose these; a screen that needs something new adds it to the shared set first. The kit is where you start, not the limit: draw the icon, state or part it lacks instead of leaving a placeholder.
- **A style-guide page** at `/styleguide` (made-up content only; in production a private product keeps it behind sign-in): every token and every component in every state, built from the same files the screens use.
- **`DESIGN.md`** in the repo root, one page: who it is for, the feel in one sentence, the reference products, each token and what it is for, the frame's widths, the component list, and a "Don't" list of the default looks from section 4 this product avoids. When the owner corrects something visual, add the correction and his reason here the same day. Point the repo's `.omp/AGENTS.md` at it, so every agent that touches a screen reads it first.
- **A test that fails on drift.** Copy `skill://design/design-check.mjs` next to the browser tests and run it over every screen, in the project's test command and its CI:

  ```js
  import { checkDesign } from "./design-check.mjs";

  test("every screen matches the style guide", async ({ page }) => {
    test.setTimeout(300_000); // up to 5 s a screen when a page keeps polling
    await signIn(page);
    const shells = { app: ["/", "/patients", "/patients/1"] };
    expect(await checkDesign(page, { styleguide: "/styleguide", shells })).toEqual([]);
  });
  ```

  In the same test, scan every screen for accessibility faults with `@axe-core/playwright`, at desktop and phone width: `expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([])`. It finds low contrast, missing labels and broken roles, which `checkDesign` does not.

  A signed-in visitor is usually sent away from the sign-in screen: give it a second test that does not sign in, with the style guide open to that test.

  It fails when a part of the frame has another position, width or height than on the other screens in its shell, when a screen uses a colour, gradient, font, type size, weight, radius, shadow or spacing (padding, gap, margin) that is not on the style-guide page, and when a page scrolls sideways. It cannot see a narrower wrapper inside the content column, a listed value used in the wrong place, `::before` and `::after`, placeholders, outlines, icons or the inside of web components; section 7 is for those. Spacing in percent comes out as odd pixels: use the scale. When it fails, fix the screen or add the piece to the style guide. Never loosen it; `data-design-skip` is only for content the product does not style (text a user wrote, an embedded map).

## 3. The owner picks from rendered options
- **The look** (a new project or a redesign): two or three visual styles.
  1. **Look at real ones.** Open two to four public pages of good products for the same job or the same people, screenshot them, and write down what each does well and what to borrow. Skip any that does not fit this product: a wrong reference is worse than none. Borrow moves, never a brand's identity, and keep their pictures out of the repo.
  2. **Write each style down:** four to six colours as hex values with roles, typefaces and scale, density, corner radius, depth, the layout in one sentence with a small text wireframe, and the one memorable element. For a tool, start from `skill://design/looks.md`. For a public site, start from the subject instead: its materials, colours, documents and signs, with a typeface that would look at home there; a neutral software typeface needs a reason. Styles differ in type, density, shape and depth, not by one accent colour.
  3. **Read it back before rendering.** Whatever you would have produced for any similar product is a default, not a choice: change it, and say why it now belongs to this one.
  4. **Render each** on the same key screen with real content.
- **The layout** (a new screen, or a new visible element on an existing screen): two or three genuinely different layouts or hierarchies, in the project's look.
- Show them as full-size screenshots in one `ask`, one question per choice, your pick preselected; unanswered takes your pick. Keep the shots in `docs/design/` and record the pick in `DESIGN.md`. Where no `ask` is available, still render, save and record them.
- Only pure fixes to an existing layout skip this step.
- Delegated visual work uses the `designer` model role. Its brief carries `DESIGN.md` and the first paragraph of this playbook.

## 4. What makes it look professional
- **One memorable element.** Each product has one thing people would recognise it by; everything around it stays quiet. In a work app that is how the main task is shown, not decoration. A drawing or illustration counts only if it holds up at full size: joins meet, the perspective agrees, nothing floats. Otherwise simplify it until it does.
- **Public pages earn the visit.** Beside saying what the business does, give the visitor something that helps him decide and that only this business could write: what to look for, what it costs, how it goes. The one thing he should do next is on every page, with the other way to reach them beside it.
- **Hierarchy.** One thing leads on each screen, by size, weight or the space around it. Headings are visibly larger or heavier than the text they head; metadata is smaller and quieter than content. Use weight and colour before another size.
- **Spacing.** Only values from the scale. Related things sit close, groups sit clearly apart, and edges line up down the page: columns start at the same place in every row of a list and in every section. The same component has the same padding everywhere.
- **Colour.** Mostly neutrals. The primary colour marks the main action and the current selection, nothing else; status colours only mean status. The main button must stand out from what it sits on: never the same hue as the page or panel behind it.
- **Actions.** In a tool each action appears once on a screen; a long public page may repeat its main one at the end. The one solid button is what the person most likely needs now; a form that is only sometimes used does not take it.
- **Type.** Only sizes from the scale, lines under about 80 characters, sentence case. Numbers in tables are tabular and right-aligned.
- **Shape.** Radius by size: small on controls, larger on cards and dialogs. Controls in one row share one height.
- **States.** Every control has hover, focus, pressed and disabled states.
- **Words.** A button says what it does ("Save visit", not "Submit"). An error says what happened and what to do next. Times, dates and missing values are written the same way on every screen, form fields included.
- **Boxes.** A card groups things that belong together; not every block needs one, and never a card inside a card.
- **Tells of a generated page.** Avoid each by name unless the owner asked for it ("don't look generic" only swaps one default for another): every block an identical rounded card with the same grey shadow; gradient washes; purple as the unexplained accent; a cream page with a serif headline and terracotta; near-black with one acid accent; newspaper hairlines with square corners; one headline word in italic or colour; all-caps or monospace labels above headings; 01 / 02 / 03 on things that are not steps; "A · B · C" strings of metadata; arrows on buttons and links; pill-shaped buttons; emoji as icons; centred text everywhere; every section fading in. When the first render shows another default, add it to the "Don't" list in `DESIGN.md`.

## 5. Every state and every shape of content
- Design and build each state: empty (first use, no data), loading, error (with what to do next), success, too much (long names, 1,000 rows), and logged out where it applies.
- Render every shape the content can take, not just the test fixture: text only, media only, text and media, one item and many, short and long. A layout judged on one shape is not judged.

## 6. Works for everyone
- Phone width (375–393 px), a small phone (320 px) and desktop: nothing overflows, overlaps or needs sideways scrolling. The phone rules are in `skill://design/defaults.md`.
- Keyboard only: every control reachable with Tab, visible focus, Enter and Escape do what people expect. Touch targets at least 44 px.
- Text contrast at least 4.5:1, a label on every input, alt text on images, color never the only signal.
- Terminal views: fit 80 columns and read well in light and dark themes.

## 7. Look at it full size, in the engine the owner uses
- Open the real thing (browser for web, a PTY for a terminal UI) and take screenshots. Judge from the screenshots, not the code. Afterwards stop only the server you started, by its port or process number, never by name: other sessions run servers too.
- One screen at a time at full size: 1440 px wide and phone width. A contact sheet of thumbnails shows what is broken, never what looks cheap.
- Then in pairs: put each screen beside the one before it and compare the frame, where the heading sits, the spacing and the controls. Anything that jumps between two screens is a defect.
- Beside the picked option: list where the built screen lost something the option had, and put it back.
- A new look or a new screen also gets fresh eyes: one `task` agent that has not seen the code gets the screenshots, the picked option and `DESIGN.md`, with this brief: "Do not praise. For every screen answer pass or fail on each point, naming the place and what you see: empty or wasted space; misaligned edges; uneven spacing; overlap, clipping or awkward wrapping; weak hierarchy; low contrast; the same thing shown two ways on two screens (times, dates, headings, rows, buttons); missing or unclear icons; no mark for the current page or state; anything on the generated-page list; anything that serves no purpose. List the fixes worst first, and what must not change."
- Fix, shoot again, compare before and after, and keep the better one: a later round is not always an improvement. Two rounds, a third only for a named fault that is still there. An empty list means no faults found, not that it looks good; the owner decides that.
- Web: screenshot in WebKit (the iPhone's engine, every iOS browser uses it) as well as Chrome, at phone width. Playwright: `npx playwright-core install webkit`. If the real page cannot run in WebKit (for example a test needs Chrome-only tooling), serialize the rendered DOM plus its stylesheets to static HTML and load that in WebKit.
- Avoid layout that engines disagree on: cross-column baseline alignment around images and buttons is one; prefer explicit line heights.
- Fix what looks off: alignment, spacing, hierarchy, awkward wrapping, anything that draws the eye away from the one job.

## Proof before "done"
- [ ] who it is for and its one job, in the plan
- [ ] more than one screen, and a new screen or a redesign: the style guide in the repo (tokens file, page frame, shared components, style-guide page, `DESIGN.md`), or the existing one followed
- [ ] with it, `checkDesign` and the accessibility scan in the test command and passing over every screen, and `checkDesign` shown failing once on a deliberate drift
- [ ] the looks or layouts shown and the pick (or the default taken)
- [ ] screenshots of the empty, loading, error and full states, and of every content shape
- [ ] a phone-width screenshot in WebKit and in Chrome; keyboard and contrast checked
- [ ] full-size final screenshots of every changed screen and the pair-by-pair pass; for a new look or screen, the fresh-eyes list with what was fixed
