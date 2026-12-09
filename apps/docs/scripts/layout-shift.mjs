// Fails on any shift in the feedback slots or unattributable source, and on any page shift once /versions.json resolves.
// Needs a fixture build with DOCS_FEEDBACK on; `node layout-shift.mjs [--out out] [--chromium path] [--widths 320,1440]`.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SWITCHER_DOCUMENT } from "./a11y-axe-helpers.mjs";
import { loadPlaywright, serve } from "./a11y-browser.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const flagValue = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
};
const WIDTHS = (flagValue("--widths") ?? "320,360,390,768,1024,1440").split(",").map(Number);
const PAGES = ["/", "/authoring/tables"];
const MANIFESTS = [
  { name: "enabled", document: SWITCHER_DOCUMENT },
  {
    name: "disabled",
    document: { ...SWITCHER_DOCUMENT, feedback: { enabled: false, muted: [], message: null } },
  },
];
const SLOT = "[data-feedback-slot]";
const BUTTON_SLOT = "[data-feedback-button-slot]";
const FEEDBACK_AREAS = `${SLOT}, ${BUTTON_SLOT}, #docs-feedback`;

const boxOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const { width, height } = el.getBoundingClientRect();
    return { width, height };
  }, selector);

// Shifts after `from` entries, ignoring the ones that follow a real input.
const shiftsAfter = (page, from) =>
  page.evaluate(
    (start) => window.__shifts.slice(start).filter((entry) => !entry.hadRecentInput),
    from,
  );

const shiftTotal = async (page, from) =>
  (await shiftsAfter(page, from)).reduce((sum, e) => sum + e.value, 0);

// A source whose node is gone (null) cannot be placed, so it counts against the run.
const flaggedSources = (page) =>
  page.evaluate(() =>
    window.__shifts.flatMap((e) => e.sources).filter((s) => s.inFeedback || s.unresolved),
  );

async function measure({ browser, base, width, coarse, manifest, pagePath, scrollTo }) {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
    bypassCSP: true,
    ...(coarse ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  await context.addInitScript((areas) => {
    window.__shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        window.__shifts.push({
          value: entry.value,
          hadRecentInput: entry.hadRecentInput,
          sources: entry.sources.map((source) => {
            const el = source.node;
            const name = el?.nodeType === 1 ? el : el?.parentElement;
            const prev = source.previousRect;
            const now = source.currentRect;
            return {
              unresolved: !el,
              inFeedback: Boolean(name?.closest(areas)),
              text: `${name?.tagName?.toLowerCase()}${name?.id ? `#${name.id}` : ""}[${[...(name?.attributes ?? [])].map((a) => a.name).join(",")}] ${prev.width}x${prev.height}@${prev.y} -> ${now.width}x${now.height}@${now.y}`,
            };
          }),
        });
    }).observe({ type: "layout-shift", buffered: true });
  }, FEEDBACK_AREAS);
  try {
    const page = await context.newPage();
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/versions.json", async (route) => {
      await held;
      await route.fulfill({ json: manifest.document });
    });
    await page.route("**/api/feedback", (route) => route.fulfill({ json: {} }));
    const response = await page.goto(base + pagePath, { waitUntil: "load" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1000);
    await page.evaluate((to) => window.scrollTo(0, to === "bottom" ? 1e7 : 0), scrollTo);
    await page.waitForTimeout(200);
    const before = {
      slot: await boxOf(page, SLOT),
      buttonSlot: await boxOf(page, BUTTON_SLOT),
      header: await boxOf(page, "#nd-page h1"),
      doc: await page.evaluate(() => document.documentElement.scrollHeight),
    };
    const settled = await page.evaluate(() => window.__shifts.length);
    release();
    const enabled = manifest.name === "enabled";
    if (enabled) await page.locator("#docs-feedback").waitFor();
    await page.waitForTimeout(500);
    const after = {
      slot: await boxOf(page, SLOT),
      buttonSlot: await boxOf(page, BUTTON_SLOT),
      header: await boxOf(page, "#nd-page h1"),
      doc: await page.evaluate(() => document.documentElement.scrollHeight),
    };
    const problems = [];
    const rendered = await page.evaluate(() => ({
      row: document.querySelector("[data-feedback-slot] #docs-feedback") !== null,
      button: document.querySelector("[data-feedback-button-slot] button") !== null,
    }));
    if (rendered.row !== enabled || rendered.button !== enabled)
      problems.push(
        `expected the row and button ${enabled ? "rendered" : "blank"}, got ${JSON.stringify(rendered)}`,
      );
    if (JSON.stringify(before) !== JSON.stringify(after))
      problems.push(`boxes changed ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    const load = await shiftTotal(page, settled);
    let interaction = 0;
    if (enabled) {
      const rowBox = await page.evaluate(() => {
        const row = document.querySelector("#docs-feedback").getBoundingClientRect();
        const slot = document.querySelector("[data-feedback-slot]").getBoundingClientRect();
        return { row: row.height + 32, slot: slot.height };
      });
      if (rowBox.row > rowBox.slot + 0.01)
        problems.push(`collapsed row ${rowBox.row}px exceeds its ${rowBox.slot}px slot`);
      const button = await page.locator("[data-feedback-button-slot] button").boundingBox();
      const slotBox = await page.locator(BUTTON_SLOT).boundingBox();
      if (!button || !slotBox || button.width > slotBox.width + 0.01)
        problems.push(`button ${button?.width}px outside its ${slotBox?.width}px slot`);
      const face = page.locator('#docs-feedback button[data-opinion="okay"]');
      await face.scrollIntoViewIfNeeded();
      const still = await boxOf(page, "#docs-feedback");
      await face.hover();
      await page.waitForTimeout(300);
      const hovered = await boxOf(page, "#docs-feedback");
      if (JSON.stringify(still) !== JSON.stringify(hovered)) problems.push("hover moved the row");
      for (let i = 0; i < 2; i++) {
        await face.evaluate((el) => el.click());
        await page.waitForTimeout(700);
      }
      interaction = await shiftTotal(page, settled);
    }
    const flagged = await flaggedSources(page);
    const unresolved = flagged.filter((source) => source.unresolved).length;
    for (const source of flagged)
      problems.push(
        source.unresolved
          ? `unattributable shift source (node already detached): ${source.text}`
          : `feedback area shifted: ${source.text}`,
      );
    const total = enabled ? interaction : load;
    if (total !== 0) {
      problems.push(`layout shift ${total}`);
      for (const entry of await shiftsAfter(page, settled))
        for (const source of entry.sources) problems.push(`  moved ${source.text}`);
    }
    return { problems, total, unresolved };
  } finally {
    await context.close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const root = path.resolve(appDir, flag("--out") ?? "out");
  const { chromium } = await loadPlaywright();
  const { server, port } = await serve(root);
  const browser = await chromium.launch({
    executablePath: flag("--chromium") ?? process.env.A11Y_CHROMIUM ?? undefined,
  });
  let failed = 0;
  let runs = 0;
  let unattributed = 0;
  try {
    for (const manifest of MANIFESTS)
      for (const coarse of [false, true])
        for (const width of WIDTHS)
          for (const scrollTo of ["top", "bottom"])
            for (const pagePath of PAGES) {
              const { problems, total, unresolved } = await measure({
                browser,
                base: `http://127.0.0.1:${port}`,
                width,
                coarse,
                manifest,
                pagePath,
                scrollTo,
              });
              runs++;
              unattributed += unresolved;
              const label = `${manifest.name} ${coarse ? "coarse" : "fine"} ${width}px ${scrollTo} ${pagePath}`;
              console.log(`${problems.length ? "FAIL" : "ok  "} ${label} shift=${total}`);
              for (const problem of problems) console.log(`        ${problem}`);
              if (problems.length) failed++;
            }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(
    `\n${runs} layout-shift runs, ${failed} failed, ${unattributed} unattributable shift sources.`,
  );
  if (failed > 0) process.exitCode = 1;
}

await main();
