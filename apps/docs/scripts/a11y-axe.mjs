import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MOBILE_PAGES,
  MOBILE_MODES,
  MOBILE_VIEWPORT,
  COLOR_VISION_PAGES,
  MODES,
  MORE_MODES,
  SEARCH_LABEL,
  SEARCH_PAGE,
  SEARCH_QUERY,
  SETTINGS_LABEL,
  SWITCHER_DOCUMENT,
  SWITCHER_LABEL,
  VISION_MODES,
  VISION_MORE_MODES,
  VISION_TRITAN_MODES,
  VISION_TRITAN_MORE_MODES,
  applyAllowlist,
  axeOptions,
  colorSchemeOf,
  colorVisionOf,
  contrastOf,
  parseArgs,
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

// Opens the search dialog and selects a result whose text carries a match highlight.
async function openSearchWithMatch(page) {
  await page.keyboard.press("Control+k");
  const input = page.locator('[role="dialog"] input');
  await input.waitFor();
  await settle(page);
  await input.fill(SEARCH_QUERY);
  const options = page.locator('[role="option"]');
  await options.first().waitFor();
  const selected = page.locator('[role="option"][aria-selected="true"]');
  for (let i = 0, n = await options.count(); i < n; i++) {
    if ((await selected.locator(".text-fd-primary").count()) > 0) return settle(page);
    await page.keyboard.press("ArrowDown");
  }
  throw new Error(`No search result for "${SEARCH_QUERY}" has a match highlight`);
}

async function openSettings(page) {
  await page.locator('#nd-sidebar button[aria-label="Display settings"]').click();
  await page.locator('[role="dialog"] .docs-segmented').first().waitFor();
  await settle(page);
}

async function openSwitcher(page) {
  await page.locator('#nd-sidebar button[aria-haspopup="dialog"]', { hasText: "v0.2" }).click();
  const toggle = page.locator('[role="dialog"][aria-label="Versions"] [data-version-group-toggle]');
  await toggle.click();
  await page.locator('[role="dialog"] a[href$="/v0.0"]').waitFor();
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
}) {
  const scheme = colorSchemeOf(mode);
  const contrast = contrastOf(mode);
  const colorVision = colorVisionOf(mode);
  const mobile = MOBILE_MODES.includes(mode)
    ? { viewport: MOBILE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
    : {};
  const context = await browser.newContext({ colorScheme: scheme, bypassCSP: true, ...mobile });
  // The key is DISPLAY_PREFERENCES.contrast.storageKey in docs-next; the data-contrast check below catches a drift.
  if (contrast)
    await context.addInitScript((value) => localStorage.setItem("docs-contrast", value), contrast);
  // Likewise DISPLAY_PREFERENCES.colorVision.storageKey, with the data-color-vision check below.
  if (colorVision)
    await context.addInitScript(
      (value) => localStorage.setItem("docs-color-vision", value),
      colorVision,
    );
  try {
    const page = await context.newPage();
    if (switcher)
      await page.route("**/versions.json", (route) => route.fulfill({ json: SWITCHER_DOCUMENT }));
    const response = await page.goto(base + pagePath, { waitUntil: "networkidle" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    const rendered = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      contrast: document.documentElement.getAttribute("data-contrast") ?? undefined,
      colorVision: document.documentElement.getAttribute("data-color-vision") ?? undefined,
    }));
    if (
      rendered.dark !== (scheme === "dark") ||
      rendered.contrast !== contrast ||
      rendered.colorVision !== colorVision
    )
      throw new Error(`${pagePath} did not render in ${mode} mode`);
    await page.addScriptTag({ content: axeSource });
    if (search) await openSearchWithMatch(page);
    if (settings) await openSettings(page);
    if (switcher) await openSwitcher(page);
    const results = await page.evaluate(
      (options) => window.axe.run(document, options),
      axeOptions(mode),
    );
    return results.violations.map((v) => ({
      mode,
      page: search
        ? SEARCH_LABEL
        : settings
          ? SETTINGS_LABEL
          : switcher
            ? SWITCHER_LABEL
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
  const visionModes = [
    ...VISION_MODES,
    ...VISION_MORE_MODES,
    ...VISION_TRITAN_MODES,
    ...VISION_TRITAN_MORE_MODES,
  ];
  const runs = [
    ...options.pages.flatMap((page) => desktopModes.map((mode) => ({ page, mode }))),
    ...COLOR_VISION_PAGES.flatMap((page) => visionModes.map((mode) => ({ page, mode }))),
    ...mobilePages.flatMap((page) => MOBILE_MODES.map((mode) => ({ page, mode }))),
    ...[...desktopModes, ...MOBILE_MODES].map((mode) => ({
      page: SEARCH_PAGE,
      mode,
      search: true,
    })),
    ...[...desktopModes, ...visionModes].map((mode) => ({
      page: SEARCH_PAGE,
      mode,
      settings: true,
    })),
    ...desktopModes.map((mode) => ({ page: SEARCH_PAGE, mode, switcher: true })),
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
    `\n${runs.length} scans (${options.pages.length} pages x ${desktopModes.length} modes, ${COLOR_VISION_PAGES.length} x ${visionModes.length} with color vision on, ${mobilePages.length} x ${MOBILE_MODES.length} at ${MOBILE_VIEWPORT.width}px, the open search dialog in all ${desktopModes.length + MOBILE_MODES.length}, and the open display settings in all ${desktopModes.length + visionModes.length}, and the open version switcher in ${desktopModes.length}): ` +
      `${violations.length} WCAG rule violations, ${allowed.length} allowlisted, ${failures.length} new; ` +
      `${bestPractice.length} best-practice findings (reported, not failing).`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

await main();
