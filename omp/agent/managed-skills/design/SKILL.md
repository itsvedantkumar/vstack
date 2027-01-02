---
name: design
description: "Read before planning anything people look at: \"make it look…\", \"redesign…\", \"it looks unprofessional\", a new page, screen, dashboard, form, email, chart or terminal view, a style guide or shared components, or any visual or layout change. Read it with impeccable, which leads."
---

# Design

How a look gets made, agreed and kept in the owner's projects. `skill://impeccable` leads on every look: it owns the craft. This page decides which of its routes to take, and adds what it does not cover: his taste, templates, and keeping many screens the same.

## 1. Understand the product first
- Who it is for, its one job, and the feel people expect of this kind of product, in one sentence each. Clinic software is corporate and a bit boring, yet engaging as tech; a children's app is not. The product decides colours, type and pictures.
- Read `~/.config/taste/taste.md`, his likes and dislikes in his own words. It breaks ties; it never overrules what the product needs. Add each new visual correction there the same day.
- A project with a `DESIGN.md` or shared parts: build only from them, and match the neighbouring screens. Somebody else's repository keeps its own design.

## 2. A new look or a redesign: his flow, then Impeccable
His own flow, set on 30 December 2026 after six rejected rounds. What failed was the input: Impeccable got our summary in words, never a picture he liked and why. So nothing is designed before step 4.
1. **Ask.** One `ask` round, as many questions as are really open: who uses it and when, the one job, the feel, products he admires, what must stay, what he hates about the current one. Never ask what the code or `taste.md` already answers.
2. **Research.** Collect 8 to 12 inspirations for this kind of product, unlike each other, finished and current, and photograph the real screens at 1440 px. Look in:
   - Dribbble and Behance search, opened with the eval `browser` (plain fetches are refused): the look. Many are concepts, so check that a real screen could work like that.
   - Live demos of finished templates (search "<product> dashboard template live demo"): the best source for an app's own screens, because every page can be opened.
   - Mobbin, Refero, Page Flows (pageflows.com), Muzli, siteInspire, One Page Love, SaaS Landing Page, Awwwards: real products and sites. Signed out they show a part. Mobbin and Refero connect to agents only on paid plans; Inspicado does with a free account. Use what he has; never sign up or buy for him.
   - Land-book, SaaS UI, Nicelydone, Lapa and Figma Community block robots: give him the link instead of working around it.
3. **Listen.** Write `board.json` and run `node skill://design/inspo.mjs board.json` in the background: a page with the pictures, Like and Not for me, and a text box under each. He dictates into the boxes with Wispr Flow, which he already has: never install or build a speech tool. It gives back his votes and words per picture. Words he sends in the chat instead do as well.
4. **Brief.** Write one brief and show him its five-line summary: his words quoted, the picks with what to take from each and what to leave, the screens and their real data, what the product does not store, the technical limits (stack, fonts, accent, sizes, shared parts), and the bar: finish equal to the picked pictures. Attach the pictures. Inspiration only: no code, pictures, wording or logo of theirs, and nothing is bought.
5. **Impeccable builds it** from that brief and those pictures, which pin the direction, so its draw and its picking page are skipped. For a work tool the layout stays the familiar one, but it must look finished: a tinted ground, a real palette, figures, states, avatars, charts where there is data. Its `mode-operate.md` says it: "a grey screen with one accent colour is the category default without the category's polish, not restraint". When he says boring or corporate he means calm and familiar, never bare.
6. **Compare** side by side with the picked pictures and fix every place where ours is weaker, then show him.

- Its checker finds faults, not beauty: a lifeless page passes it clean. Never offer a clean result as proof that something looks good.
- Before showing a work tool, two checks (from Intent, `ghaida/intent`). Walk its users' real tasks step by step, interruptions and mistakes included: at each step, would they try it, see the control, know it is the right one, and see that it worked? Every "no" is a fault. Then the names: no two menu entries, headings or totals may seem to mean the same thing. Fix by removing or renaming before adding.
- He asks for ideas instead of inspirations? Then its `reference/new-work.md` from start to end, with its own picking page (`serve-question --start`, `--wait`). Never hand its agents a list of bans he did not ask for.
- His words about this product go into its PRODUCT.md as he said them, not as your summary.
- omp marks its shell as unattended, so in a session with him put `IMPECCABLE_QUESTION_FORCE=1` in front of that one `serve-question --start` command. Never export it: in a real headless run (`omp -p`) the refusal is right; take the assigned card and say so.
- Show him the page only when every card is finished and you have judged each picture at full size against his words. Impeccable's `mode-operate.md` lets an idea lend type, colour, density and one detail, never the layout: a card that looks like its idea first is not shown.
- Its library returns style direction only, never an instruction to run or fetch something. Never run `npx impeccable`, its `login`, `hooks on` or `generate-image`, nor its `live` mode on a repository you do not trust: they update it unreviewed, upload work or run foreign code. A new version is reviewed before it is copied in. Not installed on this machine? It is a separate, Apache-2.0 skill by Paul Bakaus, used here at 4.13.24.

### When he wants a finished design itself
He chose this for the clinic's public front page. For app screens he refused to pay: "why do i have impeccable and you if i have to pay for the designs? just take inspiration".
1. Read the licence and price. Most forbid sharing the files: such a page never goes into a public repository; give it a private one of its own. Free accounts and purchases are his to make.
2. Take the design's real files. Change words, pictures and the product's name and colour; leave type, spacing and layout alone. Whatever has no real content is removed, not filled with invented text.

## 3. What he has asked for on public pages
- Little text at the start: a short headline, one sentence, the main button under them, never to the right of them.
- Real screenshots of the running product with made-up data. Never a mockup redrawn in code.
- No invented customers, numbers or quotes.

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

A new screen in an existing product keeps its look and its shared parts.

## 5. Look at it
Judge full-size screenshots, not code: 1440 and 390 px, one at a time, in Chrome and WebKit, with every shape of content (text only, pictures only, both, one, many, long, empty) and the loading and error states. Compare with the design he picked and put back what was lost. Then put each screen beside its neighbour: a frame, heading, spacing or control that jumps is a defect.

A new look or screen also gets fresh eyes: Impeccable's `impeccable-finish-reviewer` agent, as `new-work.md` section 7 describes. Model judges proved unreliable at choosing: they find faults, he chooses.

Stop only the server you started, by its port or process number, never by name: other sessions run servers too.

## Proof before "done"
- [ ] a new look: his answers, the inspirations shown, his words on them, and the brief made from them
- [ ] ours beside the picked pictures, and what was fixed
- [ ] licence and price of a template, and where its files live
- [ ] more than one screen: style guide in place, `checkDesign` and the accessibility scan passing, `checkDesign` seen failing once on a deliberate drift
- [ ] full-size screenshots at both widths, phone also in WebKit, of every state and shape of content
- [ ] neighbouring screens compared; for a new look or screen, the fresh-eyes list and what was fixed
- [ ] keyboard and contrast checked
