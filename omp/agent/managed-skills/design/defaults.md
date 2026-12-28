# Default measurements

Taken from published design systems (GitHub, Carbon, Atlassian, GOV.UK, Radix, Vercel). Use them when the project's own style guide says nothing; a picked look overrides them.

## Type
| | Work app | Public page |
|---|---|---|
| Text, size / line | 14 / 20 | 16 / 24 to 19 / 28 |
| Quiet text | 12 / 16 | 14 / 20 |
| Headings | 16 / 20, 20 / 24, 24 / 28 | 24 / 28, 32 / 36, 48 / 52 (32 / 36 on phones) |

Two weights carry a work app (400 and 600). Work app: one sans family. Public page: a face chosen for the subject, two families at most.

## Colour
- Build each ramp by job, in 12 steps (Radix Colors is a ready, tested set): 1–2 backgrounds, 3–5 control at rest, hovered, selected, 6–7 dividers, 8 strong border, 9–10 solid fill and its hover, 11–12 quiet and main text. No colour is lightened or darkened on the fly.
- Tint the greys slightly towards the primary colour.
- Text at least 4.5:1, borders of inputs and icons that carry meaning at least 3:1.
- Dark theme: its own values, never the light ones inverted. Page dark grey, each higher surface a little lighter, primary and status colours less saturated, `color-scheme: dark` set, contrast checked again.

## Tables and lists
- Row height 40 px, 32 px in dense tools, 56–64 px only for two lines. Side padding 12–16 px. One kind of row divider in the whole product.
- Header row as tall as the others, sticky when the table scrolls. Text left, numbers right, and each header aligned with its column.
- The column people look for comes first; the whole row opens the record when there is one.
- State what is shown ("40 patients") and sort by what is displayed first. Search, filters, tab and page live in the URL.
- On a phone a wide table becomes a list of two-line rows, not a sideways scroll.

## Forms
- One column, label above the field, hint between label and field, never a placeholder as the label.
- Two field widths at most in one form, full and half, so the right edges line up. Short pairs (from, to) share a row.
- 16–24 px between fields, 32 px between groups. Mark the optional ones "(optional)".
- Main button at the left edge of the form on a page, at the right in a dialog, with the quiet action beside it.
- Check on submit, keep what was typed, show the error beside its field and move focus to the first one.
- Native date and time fields follow the device's language, so they can disagree with the rest of the screen; where that shows, use a text or select field in the product's own format.

## Navigation
- Same place and size on every screen, quieter than the content, with the current page clearly marked by more than colour. Marking it must not move the other items.
- Up to five destinations: top bar on a wide screen, bottom bar on a phone. More: a side bar of 220–260 px.
- The product's name on every screen. A page below another has a link back up.

## Icons, motion, charts, pictures
- One icon family (Lucide, for example), 16 px beside text and 20 or 24 px alone, one stroke width. An icon without a word needs a name for screen readers and a tooltip.
- 100 ms for buttons, 150 ms for small openings, 250 ms for panels and messages. Nothing moves by itself more than once; respect reduced motion. A spinner appears only after 200 ms and then stays at least 300 ms.
- Bars and areas start at zero, gaps in data stay gaps, one colour per series across the product, labels on the series rather than a distant legend. The number that matters stands above the chart, largest.
- Public pages show the real thing: product screenshots, the owner's photos. No stock pictures, no text baked into a picture.

## Phones
- Input text at least 16 px, or iPhones zoom in. Touch targets at least 44 px.
- `dvh` or `svh`, not `vh`, for full-height parts; `env(safe-area-inset-*)` around fixed bars.
- Hover styles only inside `@media (hover: hover)`, and a pressed state on everything that can be tapped.
