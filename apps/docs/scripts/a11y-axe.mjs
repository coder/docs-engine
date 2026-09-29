import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEST_PRACTICE_TAGS,
  DEFAULT_MOBILE_PAGES,
  MOBILE_MODES,
  MOBILE_VIEWPORT,
  MODES,
  WCAG_TAGS,
  applyAllowlist,
  colorSchemeOf,
  parseArgs,
  resolveStaticFile,
  splitBestPractice,
  violationId,
} from "./a11y-axe-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const allowlistFile = path.join(appDir, "..", "..", ".github", "a11y-allowlist.json");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function serve(root) {
  const server = createServer(async (req, res) => {
    const direct = await resolveStaticFile(root, req.url ?? "/");
    const file = direct ?? (await resolveStaticFile(root, "/404"));
    res.writeHead(direct ? 200 : 404, {
      "content-type": TYPES[path.extname(file ?? "")] ?? "application/octet-stream",
    });
    if (file) createReadStream(file).pipe(res);
    else res.end();
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })),
  );
}

async function loadPlaywright() {
  for (const name of [process.env.A11Y_PLAYWRIGHT, "playwright", "playwright-core"]) {
    if (!name) continue;
    try {
      return await import(name);
    } catch {}
  }
  throw new Error(
    "Playwright is not installed. Run pnpm install, then pnpm exec playwright install chromium.",
  );
}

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

async function scan({ browser, base, page: pagePath, mode, axeSource }) {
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
    const results = await page.evaluate(
      (tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
      [...WCAG_TAGS, ...BEST_PRACTICE_TAGS],
    );
    return results.violations.map((v) => ({
      mode,
      page: pagePath,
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
    `\n${runs.length} scans (${options.pages.length} pages x ${MODES.length} modes, ${mobilePages.length} x ${MOBILE_MODES.length} at ${MOBILE_VIEWPORT.width}px): ` +
      `${violations.length} WCAG rule violations, ${allowed.length} allowlisted, ${failures.length} new; ` +
      `${bestPractice.length} best-practice findings (reported, not failing).`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

await main();
