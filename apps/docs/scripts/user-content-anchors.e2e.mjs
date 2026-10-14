// A `#x` link to a raw-HTML `<a id="x">`, which the sanitizer renames
// `user-content-x`, in a real browser against the stitched static export: on
// load and after a hashchange, on the root line and an archived one.
// Tabs and <details> around the anchor are covered by the jsdom tests in
// @coder/docs-next.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, serve } from "./a11y-browser.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BROWSERS = ["chromium", "firefox"];
const PAGES = ["/admin/users", "/@main/admin/users"];
const ANCHOR = "custom-role-precedence";

// Where the window should come to rest: the anchor's top less its scroll
// margin, clamped to how far the page can scroll.
const landing = (page) =>
  page.evaluate((id) => {
    const target = document.getElementById(`user-content-${id}`);
    if (!target) return null;
    const margin = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const top = target.getBoundingClientRect().top + window.scrollY - margin;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    return {
      margin,
      expected: Math.max(0, Math.min(top, max)),
      actual: window.scrollY,
    };
  }, ANCHOR);

async function settled(page) {
  await page
    .waitForFunction(() => window.scrollY > 0, undefined, { timeout: 5000 })
    .catch(() => {});
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

function verdict(where, result, fail) {
  if (!result) return fail(`${where}: #user-content-${ANCHOR} is not on the page`);
  if (result.expected <= 0) fail(`${where}: the page is too short to tell a scroll from none`);
  if (result.margin <= 0) fail(`${where}: the anchor has no scroll margin`);
  if (Math.abs(result.actual - result.expected) > 2) {
    fail(`${where}: scrolled to ${result.actual}, expected ${Math.round(result.expected)}`);
  }
}

async function check(browser, base, pagePath, fail) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 600 },
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(`${base}${pagePath}/#${ANCHOR}`, { waitUntil: "networkidle" });
    await settled(page);
    verdict(`${pagePath} on load`, await landing(page), fail);

    await page.goto(`${base}${pagePath}/`, { waitUntil: "networkidle" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate((id) => {
      window.location.hash = id;
    }, ANCHOR);
    await settled(page);
    verdict(`${pagePath} after hashchange`, await landing(page), fail);
  } finally {
    await context.close();
  }
}

async function main() {
  const root = path.resolve(appDir, process.argv[2] ?? "out");
  const playwright = await loadPlaywright(BROWSERS.join(" "));
  const { server, port } = await serve(root);
  const failures = [];
  try {
    for (const name of BROWSERS) {
      const browser = await playwright[name].launch();
      try {
        for (const pagePath of PAGES) {
          const before = failures.length;
          await check(browser, `http://127.0.0.1:${port}`, pagePath, (message) =>
            failures.push(`FAIL  ${name} ${message}`),
          );
          console.log(`${failures.length === before ? "ok   " : "FAIL "} ${name} ${pagePath}`);
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
  for (const failure of failures) console.log(failure);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
