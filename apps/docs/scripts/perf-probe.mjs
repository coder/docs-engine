#!/usr/bin/env node
// Repeatable Playwright performance probe (DOCS-991).
//
// Measures, for a fixed page set against a base URL: cold load (TTFB, DCL,
// load, LCP, request count, bytes by type, largest resources, the document's
// x-vercel-cache), prefetch health (Next.js router-prefetch/segment-prefetch
// responses by status), sidebar navigation (time to URL + title, full-reload
// detection, request count by status), and a repeat load's cache state.
//
// Playwright is an optional dependency: it is imported dynamically, and a
// missing install prints a one-line hint instead of throwing a stack trace.
//
// Usage:
//   node scripts/perf-probe.mjs --base https://coder.com \
//     --pages /beta-docs/admin/users,/beta-docs/install/kubernetes \
//     [--compare https://coder.com --compare-pages /docs/admin/users,/docs/install/kubernetes] \
//     [--runs 5] [--json out.json] [--chromium <path>] \
//     [--sidebar-selector '#nd-sidebar a[href^="<base path>/"]'] \
//     [--compare-sidebar-selector 'aside a[href^="/docs/"]']

import { writeFile } from "node:fs/promises";

const DEFAULT_RUNS = 5;
const CLASSIC_SIDEBAR_SELECTOR = 'aside a[href^="/docs/"]';

/**
 * Parse the probe's CLI flags into a plain options object. Pure, so it is
 * unit-testable without touching process.argv.
 *
 * @param {readonly string[]} argv - flags only, e.g. process.argv.slice(2)
 * @returns {{
 *   base?: string,
 *   pages: string[],
 *   compare?: string,
 *   comparePages: string[],
 *   runs: number,
 *   json?: string,
 *   chromium?: string,
 *   sidebarSelector?: string,
 *   compareSidebarSelector?: string,
 * }}
 */
export function parseArgs(argv) {
  const options = {
    base: undefined,
    pages: [],
    compare: undefined,
    comparePages: [],
    runs: DEFAULT_RUNS,
    json: undefined,
    chromium: undefined,
    sidebarSelector: undefined,
    compareSidebarSelector: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case "--base":
        options.base = next();
        break;
      case "--pages":
        options.pages = splitPages(next());
        break;
      case "--compare":
        options.compare = next();
        break;
      case "--compare-pages":
        options.comparePages = splitPages(next());
        break;
      case "--runs":
        options.runs = Number.parseInt(next(), 10);
        break;
      case "--json":
        options.json = next();
        break;
      case "--chromium":
        options.chromium = next();
        break;
      case "--sidebar-selector":
        options.sidebarSelector = next();
        break;
      case "--compare-sidebar-selector":
        options.compareSidebarSelector = next();
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }
  if (!options.runs || options.runs < 1) options.runs = DEFAULT_RUNS;
  return options;
}

function splitPages(value) {
  if (!value) return [];
  return value
    .split(",")
    .map((page) => page.trim())
    .filter(Boolean);
}

/**
 * The default sidebar link selector for a base path, matching the beta
 * site's fumadocs sidebar (`#nd-sidebar`) or, for the classic docs site's
 * fixed `/docs/` base path, its plain `aside` sidebar.
 *
 * @param {string} basePath - a page path's leading segment, e.g. "/beta-docs"
 * @returns {string} a CSS selector
 */
export function defaultSidebarSelector(basePath) {
  if (basePath === "/docs") return CLASSIC_SIDEBAR_SELECTOR;
  return `#nd-sidebar a[href^="${basePath}/"]`;
}

/**
 * The leading path segment ("base path") of a page path, e.g.
 * "/beta-docs/admin/users" -> "/beta-docs".
 *
 * @param {string} pagePath
 * @returns {string}
 */
export function basePathOf(pagePath) {
  const match = /^(\/[^/]+)/.exec(pagePath);
  return match ? match[1] : "";
}

/**
 * The median of a list of numbers. Even-length lists average the two middle
 * values. Non-finite values (a metric a run could not measure, e.g. no LCP
 * entry fired) are dropped before sorting; an all-missing list yields
 * undefined rather than NaN.
 *
 * @param {readonly number[]} values
 * @returns {number | undefined}
 */
export function median(values) {
  const finite = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (finite.length === 0) return undefined;
  const mid = Math.floor(finite.length / 2);
  if (finite.length % 2 === 0) return (finite[mid - 1] + finite[mid]) / 2;
  return finite[mid];
}

/**
 * Format a number of bytes as a compact "NNk" / "N.NM" string, or "-" for
 * undefined. Kept separate from formatTable so the unit tests can pin exact
 * rounding without rendering a whole table.
 *
 * @param {number | undefined} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}k`;
  return `${bytes}`;
}

/**
 * Format a milliseconds duration, or "-" for undefined.
 *
 * @param {number | undefined} ms
 * @returns {string}
 */
export function formatMs(ms) {
  return Number.isFinite(ms) ? `${Math.round(ms)}ms` : "-";
}

/**
 * Render an aligned, left-justified plain-text table.
 *
 * @param {string[]} headers
 * @param {string[][]} rows - each row the same length as headers
 * @returns {string}
 */
export function formatTable(headers, rows) {
  const widths = headers.map((header, col) =>
    Math.max(header.length, ...rows.map((row) => (row[col] ?? "").length)),
  );
  const renderRow = (cells) =>
    cells
      .map((cell, col) => cell.padEnd(widths[col]))
      .join("  ")
      .trimEnd();
  const separator = widths.map((width) => "-".repeat(width)).join("  ");
  return [renderRow(headers), separator, ...rows.map(renderRow)].join("\n");
}

/**
 * Build the cold-load + navigation summary table's rows for one base's
 * results across its pages.
 *
 * @param {ReadonlyArray<{ page: string, cold: object, nav: object }>} results
 * @returns {{ headers: string[], rows: string[][] }}
 */
export function buildSummaryTable(results) {
  const headers = [
    "page",
    "ttfb",
    "dcl",
    "load",
    "lcp",
    "reqs",
    "bytes",
    "cache",
    "nav ms",
    "nav reqs",
    "reload",
  ];
  const rows = results.map(({ page, cold, nav }) => [
    page,
    formatMs(cold.ttfb),
    formatMs(cold.dcl),
    formatMs(cold.load),
    formatMs(cold.lcp),
    String(cold.requestCount ?? "-"),
    formatBytes(cold.totalBytes),
    cold.cache ?? "-",
    formatMs(nav?.durationMs),
    nav ? String(nav.requestCount ?? "-") : "-",
    nav ? String(nav.fullReload) : "-",
  ]);
  return { headers, rows };
}

/**
 * Build the side-by-side comparison table between a base's and a compare
 * base's medians for matching page indexes.
 *
 * @param {ReadonlyArray<{ page: string, cold: object, nav: object }>} base
 * @param {ReadonlyArray<{ page: string, cold: object, nav: object }>} compare
 * @param {string} baseLabel
 * @param {string} compareLabel
 * @returns {{ headers: string[], rows: string[][] }}
 */
export function buildComparisonTable(base, compare, baseLabel, compareLabel) {
  const headers = [
    "page",
    `${baseLabel} ttfb`,
    `${compareLabel} ttfb`,
    `${baseLabel} load`,
    `${compareLabel} load`,
    `${baseLabel} lcp`,
    `${compareLabel} lcp`,
    `${baseLabel} nav ms`,
    `${compareLabel} nav ms`,
  ];
  const rows = base.map((b, i) => {
    const c = compare[i];
    return [
      b.page,
      formatMs(b.cold.ttfb),
      formatMs(c?.cold?.ttfb),
      formatMs(b.cold.load),
      formatMs(c?.cold?.load),
      formatMs(b.cold.lcp),
      formatMs(c?.cold?.lcp),
      formatMs(b.nav?.durationMs),
      formatMs(c?.nav?.durationMs),
    ];
  });
  return { headers, rows };
}

/**
 * Tally responses by HTTP status, as "200: 12, 404: 2".
 *
 * @param {ReadonlyArray<{ status: number }>} responses
 * @returns {string}
 */
export function summarizeByStatus(responses) {
  const byStatus = {};
  for (const response of responses) {
    byStatus[response.status] = (byStatus[response.status] || 0) + 1;
  }
  return Object.entries(byStatus)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([status, count]) => `${status}: ${count}`)
    .join(", ");
}

// --- Playwright-backed measurement (not unit tested; exercised by the
// production run recorded in the PR). ---

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    console.error(
      "Playwright is not installed. Run:\n" +
        "  pnpm add -D playwright && pnpm exec playwright install chromium\n" +
        "then re-run this probe.",
    );
    process.exit(1);
  }
}

function isPrefetchRequest(headers) {
  return Boolean(headers["next-router-prefetch"] || headers["next-router-segment-prefetch"]);
}

async function measureColdLoad(context, url) {
  const page = await context.newPage();
  // The Performance Timeline only exposes largest-contentful-paint entries
  // to a PerformanceObserver registered before they fire; getEntriesByType
  // alone never returns them. Buffer the latest value on window before the
  // page's own scripts run.
  await page.addInitScript(() => {
    window.__lcpValue = undefined;
    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length) window.__lcpValue = entries[entries.length - 1].startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // Unsupported browser; leave __lcpValue undefined.
    }
  });

  const responses = [];
  page.on("response", (response) => {
    const request = response.request();
    responses.push({
      url: response.url(),
      status: response.status(),
      type: request.resourceType(),
      prefetch: isPrefetchRequest(request.headers()),
    });
  });

  const documentResponse = await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(2000);

  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    return {
      ttfb: nav ? nav.responseStart : undefined,
      dcl: nav ? nav.domContentLoadedEventEnd : undefined,
      load: nav ? nav.loadEventEnd : undefined,
      lcp: window.__lcpValue,
    };
  });

  const bytesByType = {};
  let totalBytes = 0;
  const sized = [];
  for (const response of responses) {
    let length = 0;
    try {
      const raw = (await page.request.fetch(response.url).catch(() => null))?.headers()?.[
        "content-length"
      ];
      length = raw ? Number.parseInt(raw, 10) : 0;
    } catch {
      length = 0;
    }
    if (Number.isFinite(length) && length > 0) {
      bytesByType[response.type] = (bytesByType[response.type] || 0) + length;
      totalBytes += length;
      sized.push({ url: response.url, bytes: length });
    }
  }
  const largestResources = sized
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 5)
    .map((r) => `${formatBytes(r.bytes)} ${r.url}`);

  const prefetches = responses.filter((r) => r.prefetch);

  await page.close();

  return {
    ttfb: timing.ttfb,
    dcl: timing.dcl,
    load: timing.load,
    lcp: timing.lcp,
    requestCount: responses.length,
    totalBytes,
    bytesByType,
    largestResources,
    cache: documentResponse?.headers()["x-vercel-cache"],
    prefetchByStatus: summarizeByStatus(prefetches),
    prefetchCount: prefetches.length,
  };
}

async function measureRepeatLoad(context, url) {
  const page = await context.newPage();
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  const ttfb = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    return nav ? nav.responseStart : undefined;
  });
  await page.close();
  return { cache: response?.headers()["x-vercel-cache"], ttfb };
}

async function measureNavigation(context, url, sidebarSelector) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(1000);

  const link = page.locator(sidebarSelector).first();
  const count = await link.count();
  if (count === 0) {
    await page.close();
    return undefined;
  }
  const href = await link.getAttribute("href");
  if (!href) {
    await page.close();
    return undefined;
  }
  const targetPath = new URL(href, url).pathname.replace(/\/$/, "");

  const marker = await page.evaluate(() => {
    window.__perfProbeMarker = Math.random();
    return window.__perfProbeMarker;
  });

  const responses = [];
  page.on("response", (response) => {
    responses.push({ status: response.status() });
  });

  const start = Date.now();
  await link.click();
  await page.waitForFunction(
    (target) => location.pathname.replace(/\/$/, "") === target,
    targetPath,
    { timeout: 15000 },
  );
  await page.waitForFunction(() => (document.querySelector("h1")?.textContent?.length ?? 0) > 0);
  const durationMs = Date.now() - start;
  await page.waitForTimeout(500);

  const fullReload = await page.evaluate((m) => window.__perfProbeMarker !== m, marker);

  await page.close();

  return {
    href,
    durationMs,
    fullReload,
    requestCount: responses.length,
    byStatus: summarizeByStatus(responses),
  };
}

async function probePage({ browser, base, pagePath, sidebarSelector, runs }) {
  const url = `${base}${pagePath}`;
  const coldRuns = [];
  const navRuns = [];

  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    coldRuns.push(await measureColdLoad(context, url));
    navRuns.push(await measureNavigation(context, url, sidebarSelector));
    await context.close();
  }

  const repeatContext = await browser.newContext();
  const repeat = await measureRepeatLoad(repeatContext, url);
  await repeatContext.close();

  const cold = {
    ttfb: median(coldRuns.map((r) => r.ttfb)),
    dcl: median(coldRuns.map((r) => r.dcl)),
    load: median(coldRuns.map((r) => r.load)),
    lcp: median(coldRuns.map((r) => r.lcp)),
    requestCount: median(coldRuns.map((r) => r.requestCount)),
    totalBytes: median(coldRuns.map((r) => r.totalBytes)),
    cache: coldRuns[0]?.cache,
    prefetchByStatus: coldRuns[0]?.prefetchByStatus,
    largestResources: coldRuns[0]?.largestResources,
  };

  const navSamples = navRuns.filter(Boolean);
  const nav = navSamples.length
    ? {
        href: navSamples[0].href,
        durationMs: median(navSamples.map((r) => r.durationMs)),
        fullReload: navSamples[0].fullReload,
        requestCount: median(navSamples.map((r) => r.requestCount)),
        byStatus: navSamples[0].byStatus,
      }
    : undefined;

  return { page: pagePath, cold, nav, repeat };
}

async function probeBase({ chromium, executablePath, base, pages, sidebarSelector, runs }) {
  const browser = await chromium.launch({ executablePath });
  const results = [];
  try {
    for (const pagePath of pages) {
      const selector = sidebarSelector || defaultSidebarSelector(basePathOf(pagePath));
      results.push(await probePage({ browser, base, pagePath, sidebarSelector: selector, runs }));
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.base || options.pages.length === 0) {
    console.error(
      "Usage: node scripts/perf-probe.mjs --base <url> --pages </path,/path> " +
        "[--compare <url> --compare-pages </path,/path>] [--runs 5] [--json out.json] [--chromium <path>]",
    );
    process.exit(1);
  }

  const { chromium } = await loadPlaywright();
  const executablePath = options.chromium || process.env.PERF_PROBE_CHROMIUM || undefined;

  const baseResults = await probeBase({
    chromium,
    executablePath,
    base: options.base,
    pages: options.pages,
    sidebarSelector: options.sidebarSelector,
    runs: options.runs,
  });

  console.log(`\n== ${options.base} (median of ${options.runs} runs) ==`);
  const summary = buildSummaryTable(baseResults);
  console.log(formatTable(summary.headers, summary.rows));

  for (const result of baseResults) {
    if (result.cold.prefetchByStatus) {
      console.log(
        `   ${result.page} prefetch responses by status: ${result.cold.prefetchByStatus}`,
      );
    }
    if (result.repeat) {
      console.log(
        `   ${result.page} repeat load: x-vercel-cache=${result.repeat.cache ?? "-"} ttfb=${formatMs(result.repeat.ttfb)}`,
      );
    }
  }

  let compareResults;
  if (options.compare) {
    const comparePages = options.comparePages.length ? options.comparePages : options.pages;
    compareResults = await probeBase({
      chromium,
      executablePath,
      base: options.compare,
      pages: comparePages,
      sidebarSelector: options.compareSidebarSelector,
      runs: options.runs,
    });

    console.log(`\n== ${options.compare} (median of ${options.runs} runs) ==`);
    const compareSummary = buildSummaryTable(compareResults);
    console.log(formatTable(compareSummary.headers, compareSummary.rows));

    console.log(`\n== ${options.base} vs ${options.compare} ==`);
    const comparisonTable = buildComparisonTable(
      baseResults,
      compareResults,
      options.base,
      options.compare,
    );
    console.log(formatTable(comparisonTable.headers, comparisonTable.rows));
  }

  if (options.json) {
    await writeFile(
      options.json,
      JSON.stringify(
        { base: options.base, results: baseResults, compare: options.compare, compareResults },
        null,
        2,
      ),
    );
    console.log(`\nWrote ${options.json}`);
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href;
if (isMain) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
