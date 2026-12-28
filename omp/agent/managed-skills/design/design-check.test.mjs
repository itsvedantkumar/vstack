// Run from a folder that has Playwright installed: node --test <path to this file>
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { checkDesign } from "./design-check.mjs";

const { chromium, devices } = createRequire(join(process.cwd(), "package.json"))("playwright");

const CSS = `
  * { box-sizing: border-box; margin: 0 }
  body { font: 16px/1.5 sans-serif; color: rgb(20, 30, 40); background: rgb(250, 250, 250) }
  nav { padding: 16px; background: rgb(255, 255, 255); border-bottom: 1px solid rgb(220, 220, 220) }
  .content { max-width: 1280px; margin: 0 auto; padding: 24px }
  h1 { font-size: 28px; font-weight: 600 }
  input:focus { border-color: rgb(1, 2, 3); box-shadow: 0 0 0 3px rgb(1, 2, 3) }
  .card { padding: 16px; border-radius: 8px; box-shadow: 0 1px 2px rgb(200, 200, 200) }`;
const KIT = `<h1>Title</h1><div class="card">Card</div><select><option>One</option></select><input>`;

const html = (body) =>
  `<!doctype html><meta name="viewport" content="width=device-width"><title>t</title><style>${CSS}</style>${body}`;
const screen = (body, contentStyle = "") =>
  html(`<nav data-frame="nav">Studio</nav><main class="content" data-frame="content" style="${contentStyle}">${body}</main>`);

const OFF_GUIDE = "color: rgb(1, 2, 3); font-size: 17px; padding: 13px; background: rgb(9, 9, 9)";
const PAGES = {
  "/styleguide": screen(KIT),
  "/": screen(`<h1>Today</h1>`),
  "/patients": screen(`<h1>Patients</h1><div class="card">Ann</div>`),
  "/settings": screen(`<h1>Settings</h1><select><option>Mon</option></select>`),
  "/strict": screen(`<h1>Strict</h1>`),
  "/narrow": screen(`<h1>Narrow</h1>`, "max-width: 936px"),
  "/tall-nav": screen(`<h1>Tall</h1>`).replace(`data-frame="nav"`, `data-frame="nav" style="height: 96px"`),
  "/short-side": screen(`<div data-frame="side" style="height: 1000px">Side</div>`),
  "/long-side": screen(`<div data-frame="side" style="height: 2000px">Side</div>`),
  "/fitting-side": screen(`<div data-frame="side" style="height: 819px">Fills the window below the nav</div>`),
  "/inner-scroll": screen(`<div style="width: 1800px">Wide</div>`).replace("<main", `<div style="overflow: auto"><main`),
  "/wide-table": screen(`<div style="overflow: auto"><div style="width: 1800px">Table</div></div>`),
  "/gradient": screen(`<p id="wash" style="background: linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))">Wash</p>`),
  "/focused": screen(`<input autofocus>`),
  "/footer": screen(`<h1>Short</h1>`) + `<footer data-frame="footer">Foot</footer>`,
  "/low-footer": screen(`<h1>Long</h1><div style="height: 300px"></div>`) + `<footer data-frame="footer">Foot</footer>`,
  "/margin": screen(`<p id="gap" style="margin-top: 11px">Gap</p>`),
  "/no-shell": html(`<h1>Alone</h1>`),
  "/off-guide": screen(`<p id="odd" style="color: rgb(1, 2, 3); font-size: 17px; padding: 13px">Odd</p>`),
  "/login": html(`<h1>Sign in</h1>`),
  "/wide": screen(`<div style="position: absolute; left: 0; width: 600px">Wide</div>`),
  "/unseen": screen(`
    <p style="display: none; ${OFF_GUIDE}">Not displayed</p>
    <p style="visibility: hidden; ${OFF_GUIDE}">Not visible</p>
    <div style="display: contents; padding: 13px"><h1>Boxless parent</h1></div>
    <div style="background: transparent">No colour</div>
    <div style="background: rgba(9, 9, 9, 0)">No colour</div>
    <div style="background: oklch(0.5 0.1 200 / 0)">No colour</div>
    <div style="background: color(srgb 0.1 0.2 0.3 / 0)">No colour</div>
    <div style="border: 1px solid transparent">No border colour</div>
    <div style="box-shadow: 0 0 0 0 transparent, 0 0 9px 0 rgba(9, 9, 9, 0)">No shadow</div>
    <div class="card" style="box-shadow: 0 0 0 0 transparent, 0 1px 2px rgb(200, 200, 200)">Only the card's shadow</div>
    <select><option style="${OFF_GUIDE}">Option</option></select>
    <div style="display: flex; flex-direction: column; height: 200px"><h1 style="margin-top: auto">Pushed down</h1></div>
    <div style="width: 101px; margin: 0 auto">Centred</div>
    <span style="position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; color: rgb(1, 2, 3)">Read aloud<b style="${OFF_GUIDE}">Inside</b></span>
    <svg width="20" height="20"><text style="${OFF_GUIDE}">Icon</text></svg>
    <div data-design-skip style="${OFF_GUIDE}">Marked<p style="${OFF_GUIDE}">Inside</p></div>`),
};

// Allows the page's own stylesheet and nothing else, as a hardened app does.
const STRICT = `style-src 'sha256-${createHash("sha256").update(CSS).digest("base64")}'`;

let browser, server, baseURL;

before(async () => {
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/private") return response.writeHead(302, { location: "/login" }).end();
    if (pathname === "/strict") response.setHeader("content-security-policy", STRICT);
    response.writeHead(PAGES[pathname] ? 200 : 404, { "content-type": "text/html" });
    response.end(PAGES[pathname] ?? html("Not found"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function check(paths, device) {
  const page = await browser.newPage({ ...device, baseURL });
  try {
    return await checkDesign(page, { styleguide: "/styleguide", shells: { app: paths } });
  } finally {
    await page.close();
  }
}

test("a consistent site has no problems", async () => {
  assert.deepEqual(await check(["/", "/patients?q=ann", "/settings#hours"]), []);
});

test("a narrower content column is reported", async () => {
  assert.deepEqual(await check(["/", "/patients", "/narrow"]), [
    '1440px /narrow: frame "content" is at x=252, y=57, 936px wide; on / it is at x=80, y=57, 1280px wide',
  ]);
});

test("a taller navigation bar and the content it pushes down are reported", async () => {
  const at = (width, x, size) => [
    `${width}px /tall-nav: frame "nav" is at x=0, y=0, ${width}px wide, 96px tall; on / it is at x=0, y=0, ${width}px wide, 57px tall`,
    `${width}px /tall-nav: frame "content" is at x=${x}, y=96, ${size}px wide; on / it is at x=${x}, y=57, ${size}px wide`,
  ];
  assert.deepEqual(await check(["/", "/tall-nav"]), [...at(390, 0, 390), ...at(1440, 80, 1280)]);
});

test("a frame taller than the window may differ in height", async () => {
  assert.deepEqual(await check(["/short-side", "/long-side"]), []);
});

test("a side bar that fills the window on a short page may grow on a long one", async () => {
  assert.deepEqual(await check(["/fitting-side", "/long-side"]), []);
});

test("a page that scrolls sideways inside its own panel is reported, a wide table in its own box is not", async () => {
  assert.deepEqual(await check(["/", "/inner-scroll", "/wide-table"]), [
    "390px /inner-scroll: scrolls sideways (content is 1824px wide)",
    "1440px /inner-scroll: scrolls sideways (content is 1904px wide)",
  ]);
});

test("a gradient that is not on the style guide is reported", async () => {
  assert.deepEqual(
    await check(["/", "/gradient"]),
    [390, 1440].map(
      (width) =>
        `${width}px /gradient: background linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6)) is not on the style guide (1 elements, first: body > main.content > p#wash)`,
    ),
  );
});

test("a field that has the focus is compared as it looks at rest", async () => {
  assert.deepEqual(await check(["/", "/focused"]), []);
});

test("a footer may sit lower on a longer page", async () => {
  assert.deepEqual(await check(["/footer", "/low-footer"]), []);
});

test("an off-guide margin is reported", async () => {
  assert.deepEqual(
    await check(["/", "/margin"]),
    [390, 1440].map(
      (width) => `${width}px /margin: spacing 11px is not on the style guide (1 elements, first: body > main.content > p#gap)`,
    ),
  );
});

test("a page outside the shared shell is reported", async () => {
  const missing = (width, name) =>
    `${width}px /no-shell: no frame "${name}" (/ has one); is this page inside the shared shell?`;
  assert.deepEqual(await check(["/", "/no-shell"]), [
    missing(390, "nav"),
    missing(390, "content"),
    missing(1440, "nav"),
    missing(1440, "content"),
  ]);
});

test("values that are not on the style guide are reported per group", async () => {
  const absent = (width, value) =>
    `${width}px /off-guide: ${value} is not on the style guide (1 elements, first: body > main.content > p#odd)`;
  assert.deepEqual(
    await check(["/", "/off-guide"]),
    [390, 1440].flatMap((width) => [
      absent(width, "text colour rgb(1, 2, 3)"),
      absent(width, "font size 17px"),
      absent(width, "spacing 13px"),
    ]),
  );
});

test("a redirect to the sign-in page is reported", async () => {
  assert.deepEqual(await check(["/", "/private"]), [
    "390px /private: ended at /login; sign in first or list the final path",
    "1440px /private: ended at /login; sign in first or list the final path",
  ]);
});

test("a page wider than the phone viewport is reported", async () => {
  assert.deepEqual(await check(["/", "/wide"]), ["390px /wide: scrolls sideways (content is 600px wide)"]);
});

test("a page wider than an emulated phone is reported", async () => {
  const problems = await check(["/", "/wide"], devices["Pixel 7"]);
  assert.ok(problems.includes("390px /wide: scrolls sideways (content is 600px wide)"), problems.join("\n"));
});

test("a page with a strict style policy is checked", async () => {
  assert.deepEqual(await check(["/", "/strict"]), []);
});

test("hidden and skipped content is ignored", async () => {
  assert.deepEqual(await check(["/", "/unseen"]), []);
});

test("a missing page is reported and an empty screen list is refused", async () => {
  const page = await browser.newPage({ baseURL });
  for (const shells of [{}, { app: ["/"], auth: [] }]) {
    await assert.rejects(checkDesign(page, { styleguide: "/styleguide", shells }), {
      name: "TypeError",
      message: "checkDesign needs a styleguide path and at least one screen in every shell",
    });
  }
  await page.close();
  assert.deepEqual(await check(["/", "/gone"]), [
    "390px /gone: did not load (HTTP 404)",
    "1440px /gone: did not load (HTTP 404)",
  ]);
});
