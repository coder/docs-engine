// Keyboard, focus and pointer checks axe cannot make: button cursors, the skip
// link's Tab order and focus hand-off, the heading # links, the version switcher's More
// contrast outline in the mobile drawer, inline code that fits its line, and that each
// API code-sample tab takes a pointer click. Runs in Chromium and Firefox, at desktop
// and phone widths.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, serve } from "./a11y-browser.mjs";
import {
  INLINE_CODE_PAGES,
  MIN_BORDER_CONTRAST,
  VIEWPORTS,
  composite,
  contrastRatio,
  parseArgs,
  runName,
  runsFor,
} from "./a11y-keyboard-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const activeElement = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName.toLowerCase(),
      id: el?.id || undefined,
      skipLink: !!el?.matches(".docs-skip-link"),
      inArticle: !!el?.closest("#nd-page"),
      label: (el?.getAttribute("aria-label") ?? el?.textContent ?? "").trim().slice(0, 40),
    };
  });

const articleTabindex = (page) =>
  page.evaluate(() => document.getElementById("nd-page")?.getAttribute("tabindex") ?? null);

async function checkSkipLink(page, fail) {
  if ((await articleTabindex(page)) !== null) fail("the article carries a tabindex on load");

  await page.keyboard.press("Tab");
  const first = await activeElement(page);
  if (!first.skipLink) {
    fail(`the first Tab stop is ${first.tag} "${first.label}", not the skip link`);
    return;
  }
  const box = await page.evaluate(() => {
    const link = document.activeElement;
    const rect = link.getBoundingClientRect();
    const style = getComputedStyle(link);
    return {
      width: rect.width,
      height: rect.height,
      top: rect.top,
      left: rect.left,
      clipPath: style.clipPath,
      visibility: style.visibility,
      opacity: Number(style.opacity),
    };
  });
  const onScreen = box.top >= 0 && box.left >= 0 && box.width > 16 && box.height > 16;
  const shown = box.clipPath === "none" && box.visibility === "visible" && box.opacity > 0;
  if (!onScreen || !shown) fail(`the focused skip link is not visible (${JSON.stringify(box)})`);

  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash === "#nd-page");
  const target = await activeElement(page);
  if (target.id !== "nd-page") fail(`Enter on the skip link focused ${target.tag}#${target.id}`);

  await page.keyboard.press("Tab");
  const next = await activeElement(page);
  if (!next.inArticle) fail(`the Tab after the skip link left the article for "${next.label}"`);
  if ((await articleTabindex(page)) !== null) fail("the article keeps its tabindex after blur");
}

const HEADING = "#nd-page [data-heading]:has(> h2[id] + [data-heading-anchor])";
const ANCHOR_TITLE = "Link to this section";

// The last heading's # link: shown on focus and hover without moving the heading,
// beside the heading and named after it; it and its TOC entry scroll smoothly unless motion is reduced.
async function checkHeadingAnchor(page, browserName, fail) {
  const wrapper = page.locator(HEADING).last();
  if ((await page.locator(HEADING).count()) === 0) {
    fail("no heading has a # link beside it");
    return "no heading # link";
  }
  const heading = wrapper.locator(":scope > h2");
  const anchor = wrapper.locator(":scope > [data-heading-anchor]");
  const shown = () =>
    anchor.evaluate(
      (link) =>
        new Promise((resolve) => {
          const deadline = performance.now() + 2000;
          const frame = () => {
            const opacity = Number(getComputedStyle(link).opacity);
            if (opacity === 1 || performance.now() > deadline) return resolve(opacity);
            requestAnimationFrame(frame);
          };
          frame();
        }),
    );
  const state = () =>
    anchor.evaluate((link) => {
      const box = link.parentElement.getBoundingClientRect();
      return {
        size: `${box.width}x${box.height}`,
        title: link.title,
        text: link.previousElementSibling.textContent,
        links: link.previousElementSibling.querySelectorAll("a").length,
        aria: [link.parentElement, ...link.parentElement.querySelectorAll("*")].flatMap((el) =>
          [...el.attributes].filter((a) => a.name.startsWith("aria-")).map((a) => a.name),
        ),
      };
    });
  const idle = await state();
  if (idle.links !== 0) fail(`the heading "${idle.text}" holds ${idle.links} links`);
  if (idle.aria.length > 0) fail(`the heading and its # link carry ${idle.aria.join(", ")}`);
  if (idle.title !== ANCHOR_TITLE)
    fail(`the # link's tooltip is "${idle.title}", not "${ANCHOR_TITLE}"`);
  const named = await wrapper.getByRole("link", { name: idle.text, exact: true }).count();
  if (named !== 1) fail(`no # link is named "${idle.text}"`);
  if (browserName === "chromium") {
    // Playwright's own name computation misses a doubled heading name, so read Chromium's tree.
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    await cdp.detach();
    const text = (node) => node.name?.value ?? "";
    const headings = nodes.filter((node) => node.role?.value === "heading");
    if (!headings.some((node) => text(node) === idle.text))
      fail(`no heading is named exactly "${idle.text}"`);
    for (const node of nodes) {
      if (
        node.role?.value === "link" &&
        text(node) === idle.text &&
        node.description?.value === idle.text
      )
        fail(`a link named "${idle.text}" repeats it as its description`);
    }
  }

  await anchor.focus();
  const focusedOpacity = await shown();
  if (focusedOpacity !== 1) fail(`the focused # link has opacity ${focusedOpacity}`);
  await anchor.blur();
  await heading.hover();
  const hoveredOpacity = await shown();
  const hovered = await state();
  if (hoveredOpacity !== 1) fail(`the # link has opacity ${hoveredOpacity} on hover`);
  if (hovered.size !== idle.size)
    fail(`the heading resized on hover (${idle.size} to ${hovered.size})`);

  const id = await heading.getAttribute("id");
  const scrollAfterClick = async (link, motion) => {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-motion", value);
      history.replaceState(null, "", location.pathname);
      window.scrollTo({ top: 0, behavior: "instant" });
    }, motion);
    await link.evaluate((element) => element.click());
    const first = await page.evaluate(() => window.scrollY);
    // Settled once the position holds for ten frames.
    const last = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let y = window.scrollY;
          let still = 0;
          const frame = () => {
            if (window.scrollY !== y) [y, still] = [window.scrollY, 0];
            else if (++still >= 10) return resolve(y);
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
    );
    return { first, last, hash: await page.evaluate(() => location.hash) };
  };
  const tocEntry = page.locator(`#nd-toc a[href="#${id}"]`);
  if ((await tocEntry.count()) !== 1) fail(`the On this page list has no entry for #${id}`);
  for (const [what, link] of [
    ["the # link", anchor],
    ["the On this page entry", tocEntry],
  ]) {
    if ((await link.count()) !== 1) continue;
    const reduced = await scrollAfterClick(link, "reduced");
    if (reduced.first !== reduced.last)
      fail(`with reduced motion ${what} scrolled from ${reduced.first} instead of jumping`);
    const full = await scrollAfterClick(link, "full");
    if (full.first >= full.last)
      fail(`with full motion ${what} jumped to ${full.last} instead of scrolling`);
    for (const { hash } of [reduced, full]) {
      if (hash !== `#${id}`) fail(`${what} left the address at "${hash}", not "#${id}"`);
    }
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-motion"));
  return `heading # link and TOC entry "${idle.text}"`;
}

// The standard outline is the site's --line, which the switcher's label and chevron identify; More contrast must reach 3:1.
async function checkDrawerSwitcher(page, fail) {
  await page.evaluate(() => document.documentElement.setAttribute("data-contrast", "more"));
  await page.getByRole("button", { name: "Open Sidebar" }).click();
  const trigger = page
    .locator(
      '#nd-sidebar-mobile button.border[aria-haspopup="dialog"]:not([data-product-switcher])',
    )
    .first();
  await trigger.waitFor({ state: "visible" });
  // Wait out the border's colour transition from the standard outline.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.effect?.getTiming().iterations === Infinity || a.playState === "finished"),
  );
  const colors = await trigger.evaluate((button) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    // The canvas resolves any CSS colour syntax (oklch, color-mix, ...) to sRGB.
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const layers = [];
    for (let el = button.parentElement; el; el = el.parentElement) {
      const layer = rgba(getComputedStyle(el).backgroundColor);
      if (layer[3] === 0) continue;
      layers.push(layer);
      if (layer[3] === 1) break;
    }
    return {
      label: button.textContent.trim(),
      border: rgba(getComputedStyle(button).borderTopColor),
      layers,
    };
  });
  const background = colors.layers
    .reverse()
    .reduce((below, layer) => composite(layer, below), [255, 255, 255]);
  const border = composite(colors.border, background);
  const ratio = contrastRatio(border, background);
  const detail = `border rgb(${border.map(Math.round)}) on rgb(${background.map(Math.round)})`;
  if (ratio < MIN_BORDER_CONTRAST) {
    fail(
      `the drawer's version switcher ("${colors.label}") outline is ${ratio.toFixed(2)}:1 under More contrast, ${detail}`,
    );
  }
  return `More switcher outline ${ratio.toFixed(2)}:1`;
}

// Each code-sample tab takes a pointer click, after the tallest sample has been shown, so no panel covers the tab list.
async function checkSampleTabs(page, fail) {
  const tabs = page.locator(".coder-sample-tabs > [role=tablist] [role=tab]");
  const labels = await tabs.allTextContents();
  if (labels.length < 2) {
    fail(`expected the code-sample tabs, found ${labels.length}`);
    return "no sample tabs";
  }
  for (const label of [...labels.slice(1), labels[0]]) {
    const tab = tabs.filter({ hasText: new RegExp(`^${label}$`) });
    try {
      await tab.click({ timeout: 5000 });
    } catch (error) {
      fail(`the ${label} sample tab cannot be clicked: ${String(error.message).split("\n")[0]}`);
      continue;
    }
    if ((await tab.getAttribute("aria-selected")) !== "true") fail(`${label} is not selected`);
  }
  return `${labels.length} sample tabs clickable`;
}

async function checkButtonCursor(page, fail) {
  const buttons = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role="button"]')].map((el) => ({
      label: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40),
      disabled: el.matches(":disabled"),
      cursor: getComputedStyle(el).cursor,
    })),
  );
  for (const button of buttons) {
    const arrow = button.cursor === "default" || button.cursor === "auto";
    if (button.disabled ? button.cursor === "pointer" : arrow) {
      const state = button.disabled ? "disabled" : "enabled";
      fail(`the ${state} button "${button.label}" shows cursor ${button.cursor}`);
    }
  }
  return `${buttons.length} button cursors`;
}

async function checkInlineCodeFit(page, base, fail) {
  let boxes = 0;
  for (const pagePath of INLINE_CODE_PAGES) {
    const response = await page.goto(base + pagePath, { waitUntil: "networkidle" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    const chips = await page.evaluate(() =>
      [...document.querySelectorAll(".prose :not(pre) > code")].flatMap((code) => {
        const line = parseFloat(getComputedStyle(code.parentElement).lineHeight);
        return [...code.getClientRects()].map((rect) => ({
          text: code.textContent.slice(0, 30),
          height: rect.height,
          line,
        }));
      }),
    );
    boxes += chips.length;
    for (const chip of chips) {
      if (chip.height > chip.line + 0.5) {
        fail(
          `inline code "${chip.text}" is ${chip.height.toFixed(1)}px tall on a ${chip.line.toFixed(1)}px line, so chips on adjacent lines overlap`,
          pagePath,
        );
      }
    }
  }
  return `${boxes} inline code boxes`;
}

async function check({ browsers, base, pagePath, apiPage, run }) {
  const failures = [];
  const fail = (message, at = pagePath) => failures.push(`FAIL  ${runName(run)} ${at}: ${message}`);
  const mobile = run.viewport === "mobile";
  const context = await browsers[run.browser].newContext({
    viewport: VIEWPORTS[run.viewport],
    colorScheme: run.scheme,
    hasTouch: mobile,
    // Firefox has no mobile emulation; the width alone gives it the drawer layout.
    isMobile: mobile && run.browser === "chromium",
  });
  const notes = [];
  try {
    const page = await context.newPage();
    const response = await page.goto(base + pagePath, { waitUntil: "networkidle" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    notes.push(await checkButtonCursor(page, fail));
    await checkSkipLink(page, fail);
    if (mobile) {
      await page.goto(base + pagePath, { waitUntil: "networkidle" });
      notes.push(await checkDrawerSwitcher(page, fail));
    } else {
      await page.goto(base + pagePath, { waitUntil: "networkidle" });
      notes.push(await checkHeadingAnchor(page, run.browser, fail));
    }
    notes.push(await checkInlineCodeFit(page, base, fail));
    const api = await page.goto(base + apiPage, { waitUntil: "networkidle" });
    if (!api?.ok()) throw new Error(`${apiPage} answered ${api?.status()}`);
    notes.push(await checkSampleTabs(page, fail));
  } finally {
    await context.close();
  }
  return { failures, notes };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const root = path.resolve(appDir, options.out ?? "out");
  const playwright = await loadPlaywright(options.browsers.join(" "));
  const { server, port } = await serve(root);
  const browsers = {};
  const failures = [];
  const runs = runsFor(options.browsers);
  try {
    for (const name of options.browsers) browsers[name] = await playwright[name].launch();
    for (const run of runs) {
      const result = await check({
        browsers,
        base: `http://127.0.0.1:${port}`,
        pagePath: options.page,
        apiPage: options.apiPage,
        run,
      });
      failures.push(...result.failures);
      const status = result.failures.length === 0 ? "ok   " : "FAIL ";
      console.log(
        `${status} ${runName(run)}${result.notes.length ? ` (${result.notes.join(", ")})` : ""}`,
      );
    }
  } finally {
    await Promise.all(Object.values(browsers).map((b) => b.close()));
    server.close();
  }
  for (const failure of failures) console.log(failure);
  console.log(
    `\n${runs.length} runs on ${options.page} and ${options.apiPage}: ${failures.length} failures.`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

await main();
