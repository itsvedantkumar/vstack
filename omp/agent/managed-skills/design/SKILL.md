---
name: design
description: "Read before planning anything people look at: \"make it look…\", \"redesign…\", \"it looks unprofessional\", a new page, screen, dashboard, form, email, chart or terminal view, a style guide or shared components, or any visual or layout change. Read it before impeccable."
---

# Design

The owner's rules for anything people look at. The craft itself (type, colour, layout, motion, states, critique) comes from `skill://impeccable`; where the two differ, this page wins. Tested on 30 December 2026: he rejected or barely accepted every page an AI designed from nothing, with any skill, and liked four of seven finished templates at first sight.

## 1. Understand the product first
- Who it is for, its one job, and the feel people expect of this kind of product, in one sentence each. Clinic software is corporate and a bit boring, yet engaging as tech; a children's app is not. The product decides colours, type and pictures.
- Read `~/.config/taste/taste.md`, his likes and dislikes in his own words. It breaks ties; it never overrules what the product needs. Add each new visual correction there the same day.
- A project with a `DESIGN.md` or shared parts: build only from them, and match the neighbouring screens. Somebody else's repository keeps its own design.

## 2. A new page or a redesign starts from a finished design
1. Find four to seven finished templates that fit the product (template shops, Framer marketplace, designer kits; for an app's own screens, complete screen kits). Open each live page and drop what is broken or wrong for the product.
2. Read each licence and price. Most forbid sharing the files: such a page never goes into a public repository; give it a private one of its own. Free accounts and purchases are his to make.
3. Show the originals, unchanged, on one local HTML page with a link to each live one, and let him pick in one `ask`. Build nothing before he picks.
4. Take the picked design's real files. Change words, pictures and the product's name and colour; leave type, spacing and layout alone. Whatever has no real content is removed, not filled with invented text.
5. Nothing fits, or he wants something original: two or three quick first screens with `impeccable`, each following one real site he admires, and he picks before any full build. This replaces its own direction-picking page.

`impeccable` runs offline and pinned (switches in `~/.zshenv`). Never run `npx impeccable`, its `login`, `hooks on` or `generate-image`, nor its `live` mode on a repository you do not trust: they update it unreviewed, upload work or run foreign code. A new version is reviewed before it is copied in. Not installed on this machine? It is a separate, Apache-2.0 skill by Paul Bakaus, used here at 4.13.22.

Where he cannot be asked, take your best pick, save the pictures and say so in the report.

## 3. What he always wants
- Little text at the start: a short headline, one sentence, the main button under them, never to the right of them.
- Real screenshots of the running product with made-up data. Never a mockup redrawn in code.
- No decoration without a reason, no odd colours, no invented customers, numbers or quotes.

## 4. One look on every screen
A project of his with more than one screen gets, before its next new screen: one tokens file, one page frame (`data-frame="nav"`, `data-frame="content"`), shared components from a proven kit, a `/styleguide` page showing them all in every state (behind sign-in where the product is private), and a one-page `DESIGN.md` that `.omp/AGENTS.md` points at. Copy `skill://design/design-check.mjs` beside the browser tests:

```js
import { checkDesign } from "./design-check.mjs";

test("every screen matches the style guide", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  const shells = { app: ["/", "/patients", "/patients/1"] };
  expect(await checkDesign(page, { styleguide: "/styleguide", shells })).toEqual([]);
});
```

In the same test run `@axe-core/playwright` over each screen at both widths. The sign-in screen gets its own test, signed out. When a check fails, fix the screen or add the piece to the style guide; never loosen the check.

A new screen or a new visible part in an existing product: two or three really different layouts in its own look, rendered with real content, in one `ask`.

## 5. Look at it
Judge full-size screenshots, not code: 1440 and 390 px, one at a time, in Chrome and WebKit, with every shape of content (text only, pictures only, both, one, many, long, empty) and the loading and error states. Compare with the design he picked and put back what was lost. Then put each screen beside its neighbour: a frame, heading, spacing or control that jumps is a defect.

A new look or screen also gets fresh eyes: one agent (`designer` model role) that has not seen the code gets the screenshots and the picked design, and lists faults worst first, with the place and no praise. Model judges proved unreliable at choosing: they find faults, he chooses.

Stop only the server you started, by its port or process number, never by name: other sessions run servers too.

## Proof before "done"
- [ ] the product's feel, and the designs shown with his pick (or the default taken)
- [ ] licence and price of a template, and where its files live
- [ ] more than one screen: style guide in place, `checkDesign` and the accessibility scan passing, `checkDesign` seen failing once on a deliberate drift
- [ ] full-size screenshots at both widths, phone also in WebKit, of every state and shape of content
- [ ] neighbouring screens compared; for a new look or screen, the fresh-eyes list and what was fixed
- [ ] keyboard and contrast checked
