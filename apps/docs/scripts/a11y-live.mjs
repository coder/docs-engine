import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  bypassRoute,
  fetchWithBypass,
  liveRuns,
  liveTags,
  parseLiveArgs,
  parseSitemap,
  pool,
  rebase,
  renderMarkdown,
  summarize,
} from "./a11y-live-helpers.mjs";
import { loadAxeSource, loadPlaywright } from "./a11y-browser.mjs";

// Scans a deployed site page by page from its sitemap. Report-only: it never fails on findings.

async function scanPage(browser, axeSource, { url, label: mode, colorScheme, contrast }, scan) {
  const context = await browser.newContext({ colorScheme, contrast, bypassCSP: true });
  try {
    if (scan.secret) await context.route("**/*", bypassRoute(scan.base, scan.secret));
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    if (!response?.ok()) return { url, mode, error: `HTTP ${response?.status()}` };
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await page.addScriptTag({ content: axeSource });
    const results = await page.evaluate(
      (tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
      scan.tags,
    );
    return {
      url,
      mode,
      violations: results.violations.map((v) => ({
        rule: v.id,
        impact: v.impact,
        help: v.help,
        helpUrl: v.helpUrl,
        tags: v.tags,
        nodes: v.nodes.map((n) => ({ target: n.target, html: n.html })),
      })),
    };
  } catch (error) {
    return { url, mode, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await context.close();
  }
}

async function main() {
  const options = parseLiveArgs(process.argv.slice(2), process.env);
  const out = path.resolve(options.out ?? "a11y-live");
  // Read from the environment only, so the secret never lands in a file or a shell history.
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || undefined;
  const tags = liveTags(options);
  const response = await fetchWithBypass(options.sitemap, { base: options.base, secret });
  if (!response.ok) throw new Error(`${options.sitemap} answered ${response.status}`);
  let urls = parseSitemap(await response.text())
    .map((loc) => rebase(loc, options.sitemap, options.base))
    .filter(Boolean);
  if (options.limit) urls = urls.slice(0, options.limit);
  const runs = liveRuns(urls, options);

  const [{ chromium }, axeSource] = await Promise.all([
    loadPlaywright(),
    loadAxeSource(options.axe),
  ]);
  const browser = await chromium.launch({
    executablePath: options.chromium ?? process.env.A11Y_CHROMIUM ?? undefined,
  });
  let done = 0;
  let results;
  try {
    results = await pool(runs, options.concurrency, options.delay, async (run) => {
      const { url, label: mode } = run;
      const result = await scanPage(browser, axeSource, run, { base: options.base, secret, tags });
      done++;
      const status = result.error ? `error: ${result.error}` : `${result.violations.length} rules`;
      console.log(`[${done}/${runs.length}] ${mode} ${url} ${status}`);
      return result;
    });
  } finally {
    await browser.close();
  }

  const errors = results.filter((r) => r.error);
  const scanned = results.filter((r) => !r.error);
  const rules = summarize(results);
  const report = {
    base: options.base,
    sitemap: options.sitemap,
    date: new Date().toISOString(),
    tags,
    modes: [...new Set(runs.map((run) => run.label))],
    pages: new Set(scanned.map((r) => r.url)).size,
    scanned: scanned.length,
    errors,
    rules,
    results: scanned,
  };
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "axe-live.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(path.join(out, "axe-live.md"), renderMarkdown(report));
  console.log(
    `\n${report.pages} pages scanned in ${report.scanned} runs, ${errors.length} runs failed, ${rules.length} rules failed. Report in ${out}`,
  );
  // Findings never fail the sweep, but a sweep that scanned nothing must not pass as clean.
  if (report.scanned === 0) {
    console.error("No page could be scanned.");
    process.exitCode = 1;
  }
}

await main();
