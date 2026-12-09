import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MOBILE_PAGES,
  FEEDBACK_LABEL,
  MOBILE_MODES,
  MOBILE_VIEWPORT,
  MODES,
  MORE_MODES,
  PRODUCT_PAGES,
  SEARCH_LABEL,
  SEARCH_PAGE,
  SEARCH_QUERY,
  SETTINGS_LABEL,
  SWITCHER_DOCUMENT,
  SWITCHER_LABEL,
  applyAllowlist,
  axeOptions,
  colorSchemeOf,
  contrastOf,
  parseArgs,
  productLabel,
  splitBestPractice,
  violationId,
} from "./a11y-axe-helpers.mjs";
import { loadAxeSource, loadPlaywright, serve } from "./a11y-browser.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const allowlistFile = path.join(appDir, "..", "..", ".github", "a11y-allowlist.json");

// axe samples colours as drawn, so wait out the dialog's open animation and row transitions.
const settle = (page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.effect?.getTiming().iterations === Infinity || a.playState === "finished"),
  );

// Opens the search dialog with results listed; the match highlight is a CSS highlight axe cannot see.
async function openSearchWithMatch(page) {
  await page.keyboard.press("Control+k");
  const input = page.locator('[role="dialog"] input');
  await input.waitFor();
  await settle(page);
  await input.fill(SEARCH_QUERY);
  await page.locator('[role="option"]').first().waitFor();
  await page.locator('[role="option"][aria-selected="true"]').waitFor();
  return settle(page);
}

async function openSettings(page) {
  await page.locator('#nd-sidebar button[aria-label="Display settings"]').click();
  await page.locator('[role="dialog"] .docs-segmented').first().waitFor();
  await settle(page);
}

async function openProductSwitcher(page) {
  await page.locator("#nd-sidebar [data-product-switcher]").click();
  await page
    .locator('[role="dialog"][aria-label="Products"] [data-product-item]')
    .first()
    .waitFor();
  await settle(page);
}

async function openSwitcher(page) {
  await page.locator('#nd-sidebar button[aria-haspopup="dialog"]', { hasText: "v0.2" }).click();
  const toggle = page.locator('[role="dialog"][aria-label="Versions"] [data-version-group-toggle]');
  await toggle.click();
  await page.locator('[role="dialog"] a[href$="/v0.0"]').waitFor();
  await settle(page);
}

async function openFeedback(page) {
  await page.locator('#docs-feedback button[data-opinion="okay"]').click();
  await page.locator("#docs-feedback textarea").waitFor();
  await settle(page);
}

async function scan({
  browser,
  base,
  page: pagePath,
  mode,
  axeSource,
  search,
  settings,
  switcher,
  products,
  feedback,
}) {
  const scheme = colorSchemeOf(mode);
  const contrast = contrastOf(mode);
  const mobile = MOBILE_MODES.includes(mode)
    ? { viewport: MOBILE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
    : {};
  const context = await browser.newContext({ colorScheme: scheme, bypassCSP: true, ...mobile });
  // The key is DISPLAY_PREFERENCES.contrast.storageKey in docs-next; the data-contrast check below catches a drift.
  if (contrast)
    await context.addInitScript((value) => localStorage.setItem("docs-contrast", value), contrast);
  try {
    const page = await context.newPage();
    await page.route("**/versions.json", (route) => route.fulfill({ json: SWITCHER_DOCUMENT }));
    await page.route("**/api/feedback", (route) => route.fulfill({ json: {} }));
    const response = await page.goto(base + pagePath, { waitUntil: "networkidle" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    const rendered = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      contrast: document.documentElement.getAttribute("data-contrast") ?? undefined,
    }));
    if (rendered.dark !== (scheme === "dark") || rendered.contrast !== contrast)
      throw new Error(`${pagePath} did not render in ${mode} mode`);
    await page.addScriptTag({ content: axeSource });
    await page.locator("#docs-feedback").waitFor();
    if (search) await openSearchWithMatch(page);
    if (settings) await openSettings(page);
    if (switcher) await openSwitcher(page);
    if (products) await openProductSwitcher(page);
    if (feedback) await openFeedback(page);
    const results = await page.evaluate(
      (options) => window.axe.run(document, options),
      axeOptions(mode),
    );
    return results.violations.map((v) => ({
      mode,
      page: feedback
        ? FEEDBACK_LABEL
        : search
          ? SEARCH_LABEL
          : settings
            ? SETTINGS_LABEL
            : switcher
              ? SWITCHER_LABEL
              : products
                ? productLabel(pagePath)
                : pagePath,
      rule: v.id,
      impact: v.impact,
      help: v.help,
      tags: v.tags,
      targets: v.nodes.map((n) => n.target.join(" ")),
    }));
  } finally {
    await context.close();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const root = path.resolve(appDir, options.out ?? "out");
  const mobilePages = options.mobilePages ?? DEFAULT_MOBILE_PAGES;
  const [{ chromium }, axeSource] = await Promise.all([
    loadPlaywright(),
    loadAxeSource(options.axe),
  ]);
  const allowlist = JSON.parse(await readFile(allowlistFile, "utf8"));
  const { server, port } = await serve(root);
  const browser = await chromium.launch({
    executablePath: options.chromium ?? process.env.A11Y_CHROMIUM ?? undefined,
  });
  const desktopModes = [...MODES, ...MORE_MODES];
  const runs = [
    ...options.pages.flatMap((page) => desktopModes.map((mode) => ({ page, mode }))),
    ...mobilePages.flatMap((page) => MOBILE_MODES.map((mode) => ({ page, mode }))),
    ...[...desktopModes, ...MOBILE_MODES].map((mode) => ({
      page: SEARCH_PAGE,
      mode,
      search: true,
    })),
    ...desktopModes.map((mode) => ({ page: SEARCH_PAGE, mode, settings: true })),
    ...desktopModes.map((mode) => ({ page: SEARCH_PAGE, mode, switcher: true })),
    ...[...desktopModes, ...MOBILE_MODES].map((mode) => ({
      page: SEARCH_PAGE,
      mode,
      feedback: true,
    })),
    ...PRODUCT_PAGES.flatMap((page) =>
      desktopModes.map((mode) => ({ page, mode, products: true })),
    ),
  ];
  const found = [];
  try {
    for (const run of runs) {
      found.push(...(await scan({ browser, base: `http://127.0.0.1:${port}`, ...run, axeSource })));
    }
  } finally {
    await browser.close();
    server.close();
  }
  const { wcag: violations, bestPractice } = splitBestPractice(found);
  const { failures, allowed, stale } = applyAllowlist(
    violations,
    allowlist,
    options.pages,
    mobilePages,
  );
  for (const v of bestPractice)
    console.log(`best-practice ${violationId(v.mode, v.page, v.rule)} [${v.impact}] ${v.help}`);
  for (const v of allowed)
    console.log(`known ${violationId(v.mode, v.page, v.rule)} (${v.targets.length} nodes)`);
  for (const v of failures) {
    console.log(`FAIL  ${violationId(v.mode, v.page, v.rule)} [${v.impact}] ${v.help}`);
    for (const target of v.targets) console.log(`        ${target}`);
  }
  for (const entry of stale) console.log(`stale allowlist entry, remove it: ${entry}`);
  console.log(
    `\n${runs.length} scans (${options.pages.length} pages x ${desktopModes.length} modes, ${mobilePages.length} x ${MOBILE_MODES.length} at ${MOBILE_VIEWPORT.width}px, the open search dialog and the open feedback row in all ${desktopModes.length + MOBILE_MODES.length} each, the open display settings and version switcher in ${desktopModes.length} each, and the open product switcher on ${PRODUCT_PAGES.length} pages in ${desktopModes.length}): ` +
      `${violations.length} WCAG rule violations, ${allowed.length} allowlisted, ${failures.length} new; ` +
      `${bestPractice.length} best-practice findings (reported, not failing).`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

await main();
