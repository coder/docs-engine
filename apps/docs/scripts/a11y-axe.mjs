import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEST_PRACTICE_TAGS,
  DEFAULT_MOBILE_PAGES,
  MOBILE_MODES,
  MOBILE_VIEWPORT,
  MODES,
  SEARCH_LABEL,
  SEARCH_PAGE,
  SEARCH_QUERY,
  WCAG_TAGS,
  applyAllowlist,
  colorSchemeOf,
  parseArgs,
  splitBestPractice,
  violationId,
} from "./a11y-axe-helpers.mjs";
import { loadPlaywright, serve } from "./a11y-browser.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const allowlistFile = path.join(appDir, "..", "..", ".github", "a11y-allowlist.json");

async function loadAxeSource(explicit) {
  const file = explicit ?? process.env.AXE_CORE_PATH;
  if (file) return readFile(file, "utf8");
  try {
    return await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  } catch {
    throw new Error(
      "axe-core is not installed. Run pnpm install, pass --axe <path to axe.min.js>, or set AXE_CORE_PATH.",
    );
  }
}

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

async function scan({ browser, base, page: pagePath, mode, axeSource, search = false }) {
  const scheme = colorSchemeOf(mode);
  const mobile = MOBILE_MODES.includes(mode)
    ? { viewport: MOBILE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
    : {};
  const context = await browser.newContext({ colorScheme: scheme, bypassCSP: true, ...mobile });
  try {
    const page = await context.newPage();
    const response = await page.goto(base + pagePath, { waitUntil: "networkidle" });
    if (!response?.ok()) throw new Error(`${pagePath} answered ${response?.status()}`);
    const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (dark !== (scheme === "dark")) throw new Error(`${pagePath} did not render in ${mode} mode`);
    await page.addScriptTag({ content: axeSource });
    if (search) await openSearchWithMatch(page);
    const results = await page.evaluate(
      (tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
      [...WCAG_TAGS, ...BEST_PRACTICE_TAGS],
    );
    return results.violations.map((v) => ({
      mode,
      page: search ? SEARCH_LABEL : pagePath,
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
  const runs = [
    ...options.pages.flatMap((page) => MODES.map((mode) => ({ page, mode }))),
    ...mobilePages.flatMap((page) => MOBILE_MODES.map((mode) => ({ page, mode }))),
    ...[...MODES, ...MOBILE_MODES].map((mode) => ({ page: SEARCH_PAGE, mode, search: true })),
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
    `\n${runs.length} scans (${options.pages.length} pages x ${MODES.length} modes, ${mobilePages.length} x ${MOBILE_MODES.length} at ${MOBILE_VIEWPORT.width}px, and the open search dialog in all ${MODES.length + MOBILE_MODES.length}): ` +
      `${violations.length} WCAG rule violations, ${allowed.length} allowlisted, ${failures.length} new; ` +
      `${bestPractice.length} best-practice findings (reported, not failing).`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

await main();
