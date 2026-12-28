// Compares every screen of a web app with its style-guide page, in a real browser.
// Shared layout parts carry data-frame="<name>"; the column each page fills is named "content",
// the one part whose height may differ. Content the product does not style (text a user wrote,
// an embedded map) sits inside data-design-skip.

const STILL_CSS =
  "*,*::before,*::after{transition:none!important;animation:none!important}" +
  "html{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}";
const MAX_PER_GROUP = 5;

/** @returns {Promise<string[]>} problems; empty when every screen matches the style guide */
export async function checkDesign(page, { styleguide, shells, viewports = [[390, 844], [1440, 900]] }) {
  const screens = Object.values(shells ?? {});
  if (typeof styleguide !== "string" || !screens.length || screens.some((paths) => !paths.length)) {
    throw new TypeError("checkDesign needs a styleguide path and at least one screen in every shell");
  }

  const problems = [];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    const report = (path, found) => problems.push(...found.map((problem) => `${width}px ${path}: ${problem}`));

    const guide = await visit(page, styleguide, width);
    report(styleguide, guide.problems);
    if (!guide.values) continue;

    for (const paths of screens) {
      let first;
      for (const path of paths) {
        const screen = await visit(page, path, width);
        first ??= { path, frames: screen.frames };
        report(path, screen.problems);
        // Without values another page came up instead: comparing that one would only add noise.
        if (!screen.values) continue;
        report(path, compareFrames(screen.frames, first, path, height));
        report(path, compareValues(screen.values, guide.values));
      }
    }
  }
  return problems;
}

async function visit(page, path, width) {
  // goto returns no response when only the hash changes; a reload makes it a real visit.
  const response = (await page.goto(path, { waitUntil: "load" })) ?? (await page.reload({ waitUntil: "load" }));
  if (!response || response.status() >= 400) {
    return { problems: [`did not load (HTTP ${response?.status() ?? "no response"})`] };
  }
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch((error) => {
    if (error.name !== "TimeoutError") throw error;
  });

  const finalPath = new URL(page.url()).pathname;
  if (finalPath !== new URL(path, page.url()).pathname) {
    return { problems: [`ended at ${finalPath}; sign in first or list the final path`] };
  }

  await page.evaluate(() => document.fonts.ready.then(() => { }));
  // A constructed stylesheet, because a strict style-src policy blocks an added <style>.
  await page.evaluate((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, STILL_CSS);
  const { frames, values, scrollWidth } = await page.evaluate(collect);
  return {
    frames,
    values,
    // Not window.innerWidth: an emulated phone zooms out to fit, so there it equals the overflow.
    problems: scrollWidth > width ? [`scrolls sideways (content is ${scrollWidth}px wide)`] : [],
  };
}

/** Runs inside the page, so it can use nothing from this file. */
function collect() {
  const SKIP = "option, optgroup, script, style, noscript, template, head, [data-design-skip]";
  const SIDES = ["top", "right", "bottom", "left"];
  const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"];
  // Computed colours are rgba(r, g, b, 0) or, in modern spaces, "name(... / 0)".
  const NO_COLOUR = /^transparent$|^rgba\(.*, 0\)$|\/ (0|none)\)$/;
  // A computed shadow is a list of layers, each a colour and then its lengths.
  const drawnLayers = (shadow) =>
    shadow
      .split(/, (?![^()]*\))/)
      .filter((layer) => layer !== "none" && !NO_COLOUR.test(layer.replace(/ -?[\d.]+px.*$/, "")))
      .join(", ");

  // Browsers with no computedStyleMap report an automatic margin only as the pixels it came to.
  const canTellAuto = "computedStyleMap" in Element.prototype;

  const tenth = (number) => Math.round(number * 10) / 10;
  const isVisible = (element, style) => element.getClientRects().length > 0 && style.visibility === "visible";
  // Content kept only for screen readers is clipped to a single pixel.
  const isClipped = (element, style) => {
    if (style.position !== "absolute" || style.overflow !== "hidden") return false;
    const { width, height } = element.getBoundingClientRect();
    return width <= 1 && height <= 1;
  };
  const label = (element) => {
    const id = element.getAttribute("id");
    return element.localName + (id ? `#${id}` : "") + (element.classList.length ? `.${element.classList[0]}` : "");
  };
  const shortPath = (element) =>
    [element.parentElement?.parentElement, element.parentElement, element].filter(Boolean).map(label).join(" > ");

  // A field that takes the focus on load would be compared in its focused look.
  document.activeElement?.blur();
  // A hash in the path may have scrolled the page.
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  const frames = [];
  for (const element of document.querySelectorAll("[data-frame]")) {
    if (!isVisible(element, getComputedStyle(element))) continue;
    const { x, y, width, height } = element.getBoundingClientRect();
    frames.push({ name: element.dataset.frame, x: tenth(x), y: tenth(y), width: tenth(width), height: tenth(height) });
  }

  // The page itself, or the panel around the content when that is what scrolls.
  let { scrollWidth } = document.documentElement;
  for (let box = document.querySelector('[data-frame="content"]'); box; box = box.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(box).overflowX);
    if (scrolls && box.scrollWidth > box.clientWidth) scrollWidth = Math.max(scrollWidth, box.scrollWidth);
  }

  const values = {
    "text colour": {},
    font: {},
    "font size": {},
    "font weight": {},
    background: {},
    "border colour": {},
    "corner radius": {},
    shadow: {},
    spacing: {},
  };
  const clipped = new Set();
  for (const element of document.querySelectorAll("*")) {
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || element.closest(SKIP)) continue;
    const style = getComputedStyle(element);
    if (clipped.has(element.parentElement) || isClipped(element, style)) {
      clipped.add(element);
      continue;
    }
    if (!isVisible(element, style)) continue;

    const get = (property) => style.getPropertyValue(property);
    // A value used on several sides of one element counts as one element.
    const add = (group, found) => {
      for (const value of new Set(found)) {
        values[group][value] ??= { count: 0, first: shortPath(element) };
        values[group][value].count += 1;
      }
    };

    const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    if (hasText || element.matches("input, textarea, select")) {
      add("text colour", [get("color")]);
      add("font", [get("font-family")]);
      add("font size", [get("font-size")]);
      add("font weight", [get("font-weight")]);
    }
    add("background", [get("background-color")].filter((value) => !NO_COLOUR.test(value)));
    add("background", [get("background-image")].filter((value) => value.includes("gradient(")));
    add(
      "border colour",
      SIDES.filter((side) => get(`border-${side}-width`) !== "0px" && get(`border-${side}-style`) !== "none")
        .map((side) => get(`border-${side}-color`))
        .filter((value) => !NO_COLOUR.test(value)),
    );
    add("corner radius", CORNERS.map((corner) => get(`border-${corner}-radius`)).filter((value) => value !== "0px"));
    add("shadow", [drawnLayers(get("box-shadow"))].filter(Boolean));
    const margins = canTellAuto
      ? SIDES.map((side) => `margin-${side}`).filter(
        (margin) => get(margin) !== "0px" && String(element.computedStyleMap().get(margin)) !== "auto",
      )
      : [];
    add(
      "spacing",
      [...SIDES.map((side) => `padding-${side}`), "row-gap", "column-gap", ...margins]
        .map((property) => get(property).replace(/^-/, "")) // a negative margin undoes a step of the same scale
        .filter((value) => value !== "0px" && value !== "normal"),
    );
  }

  return { frames, values, scrollWidth };
}

function compareFrames(frames, first, path, windowHeight) {
  if (!first.frames) return []; // the first screen did not load and is already reported
  if (path === first.path && !frames.length) return ["no data-frame elements; mark the shared page frame"];

  const problems = [];
  const here = Map.groupBy(frames, (frame) => frame.name);
  const there = Map.groupBy(first.frames, (frame) => frame.name);
  for (const [name, found] of here) {
    if (found.length > 1) problems.push(`frame "${name}" appears ${found.length} times`);
  }
  for (const name of there.keys()) {
    if (!here.has(name)) {
      problems.push(`no frame "${name}" (${first.path} has one); is this page inside the shared shell?`);
    }
  }
  for (const [name, [frame]] of here) {
    const [ref] = there.get(name) ?? [];
    if (!ref) {
      problems.push(`frame "${name}" is not on ${first.path}`);
      continue;
    }
    // A side bar that reaches the bottom of the window grows with the page.
    const fixedHeight = name !== "content" && Math.min(bottom(frame), bottom(ref)) < windowHeight;
    // A footer sits wherever the content ends.
    const fixedTop = !isBelowContent(frame, here) && !isBelowContent(ref, there);
    if (
      differs(frame.x, ref.x) ||
      differs(frame.width, ref.width) ||
      (fixedTop && differs(frame.y, ref.y)) ||
      (fixedHeight && differs(frame.height, ref.height))
    ) {
      const place = ({ x, y, width, height }) =>
        `at x=${x}, y=${y}, ${width}px wide` + (fixedHeight ? `, ${height}px tall` : "");
      problems.push(`frame "${name}" is ${place(frame)}; on ${first.path} it is ${place(ref)}`);
    }
  }
  return problems;
}

const bottom = (frame) => frame.y + frame.height;

function isBelowContent(frame, frames) {
  const [content] = frames.get("content") ?? [];
  return content !== undefined && frame !== content && frame.y >= bottom(content) - 0.5;
}

// More than 0.5 px, counted in tenths because 0.1 steps are not exact in floating point.
const differs = (a, b) => Math.round(Math.abs(a - b) * 10) > 5;

function compareValues(values, guide) {
  return Object.entries(values).flatMap(([group, found]) => {
    const absent = Object.entries(found).filter(([value]) => !Object.hasOwn(guide[group], value));
    const problems = absent
      .slice(0, MAX_PER_GROUP)
      .map(
        ([value, { count, first }]) =>
          `${group} ${value} is not on the style guide (${count} elements, first: ${first})`,
      );
    if (absent.length > MAX_PER_GROUP) problems.push(`${group}: and ${absent.length - MAX_PER_GROUP} more`);
    return problems;
  });
}
