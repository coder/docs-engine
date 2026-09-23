import assert from "node:assert/strict";
import { test } from "node:test";
import {
  basePathOf,
  buildComparisonTable,
  buildSummaryTable,
  defaultSidebarSelector,
  formatBytes,
  formatMs,
  formatTable,
  median,
  parseArgs,
  summarizeByStatus,
} from "./perf-probe.mjs";

test("parseArgs reads base, pages, and defaults runs to 5", () => {
  const options = parseArgs([
    "--base",
    "https://coder.com",
    "--pages",
    "/beta-docs/admin/users,/beta-docs/install",
  ]);
  assert.equal(options.base, "https://coder.com");
  assert.deepEqual(options.pages, ["/beta-docs/admin/users", "/beta-docs/install"]);
  assert.equal(options.runs, 5);
  assert.equal(options.compare, undefined);
  assert.deepEqual(options.comparePages, []);
});

test("parseArgs reads compare, runs, json, and chromium flags", () => {
  const options = parseArgs([
    "--base",
    "https://coder.com",
    "--pages",
    "/beta-docs/admin/users",
    "--compare",
    "https://coder.com",
    "--compare-pages",
    "/docs/admin/users",
    "--runs",
    "2",
    "--json",
    "out.json",
    "--chromium",
    "/path/to/chrome",
  ]);
  assert.equal(options.compare, "https://coder.com");
  assert.deepEqual(options.comparePages, ["/docs/admin/users"]);
  assert.equal(options.runs, 2);
  assert.equal(options.json, "out.json");
  assert.equal(options.chromium, "/path/to/chrome");
});

test("parseArgs reads sidebar selector overrides", () => {
  const options = parseArgs([
    "--base",
    "https://coder.com",
    "--pages",
    "/beta-docs/admin/users",
    "--sidebar-selector",
    "#nd-sidebar a",
    "--compare-sidebar-selector",
    "aside a",
  ]);
  assert.equal(options.sidebarSelector, "#nd-sidebar a");
  assert.equal(options.compareSidebarSelector, "aside a");
});

test("parseArgs falls back to the default run count for an invalid --runs", () => {
  assert.equal(parseArgs(["--runs", "0"]).runs, 5);
  assert.equal(parseArgs(["--runs", "abc"]).runs, 5);
});

test("parseArgs rejects an unknown flag", () => {
  assert.throws(() => parseArgs(["--nope"]), /Unknown flag: --nope/);
});

test("basePathOf takes the leading path segment", () => {
  assert.equal(basePathOf("/beta-docs/admin/users"), "/beta-docs");
  assert.equal(basePathOf("/docs/install/kubernetes"), "/docs");
  assert.equal(basePathOf("/"), "");
});

test("defaultSidebarSelector matches the beta site's fumadocs sidebar", () => {
  assert.equal(defaultSidebarSelector("/beta-docs"), '#nd-sidebar a[href^="/beta-docs/"]');
});

test("defaultSidebarSelector matches the classic site's fixed /docs/ sidebar", () => {
  assert.equal(defaultSidebarSelector("/docs"), 'aside a[href^="/docs/"]');
});

test("median averages the two middle values of an even-length list", () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test("median returns the middle value of an odd-length list", () => {
  assert.equal(median([5, 1, 3]), 3);
});

test("median drops non-finite samples before sorting", () => {
  assert.equal(median([10, Number.NaN, 20, undefined]), 15);
});

test("median returns undefined when every sample is missing", () => {
  assert.equal(median([Number.NaN, undefined]), undefined);
  assert.equal(median([]), undefined);
});

test("formatBytes renders kilobytes and megabytes compactly", () => {
  assert.equal(formatBytes(512), "512");
  assert.equal(formatBytes(2048), "2k");
  assert.equal(formatBytes(1_572_864), "1.5M");
  assert.equal(formatBytes(undefined), "-");
});

test("formatMs rounds to the nearest millisecond", () => {
  assert.equal(formatMs(123.7), "124ms");
  assert.equal(formatMs(undefined), "-");
});

test("formatTable pads columns to the widest cell and separates the header", () => {
  const table = formatTable(
    ["page", "ttfb"],
    [
      ["/admin/users", "120ms"],
      ["/install/kubernetes", "80ms"],
    ],
  );
  const lines = table.split("\n");
  assert.equal(lines[0], "page                 ttfb");
  assert.equal(lines[1], "-------------------  -----");
  assert.equal(lines[2], "/admin/users         120ms");
  assert.equal(lines[3], "/install/kubernetes  80ms");
});

test("summarizeByStatus tallies responses by status in ascending order", () => {
  assert.equal(
    summarizeByStatus([{ status: 404 }, { status: 200 }, { status: 200 }]),
    "200: 2, 404: 1",
  );
});

test("summarizeByStatus returns an empty string for no responses", () => {
  assert.equal(summarizeByStatus([]), "");
});

test("buildSummaryTable renders one row per page with medians", () => {
  const table = buildSummaryTable([
    {
      page: "/beta-docs/admin/users",
      cold: {
        ttfb: 100,
        dcl: 200,
        load: 300,
        lcp: 400,
        requestCount: 12,
        totalBytes: 204800,
        cache: "HIT",
      },
      nav: { durationMs: 150, requestCount: 3, fullReload: false },
    },
  ]);
  assert.deepEqual(table.headers, [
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
  ]);
  assert.deepEqual(table.rows[0], [
    "/beta-docs/admin/users",
    "100ms",
    "200ms",
    "300ms",
    "400ms",
    "12",
    "200k",
    "HIT",
    "150ms",
    "3",
    "false",
  ]);
});

test("buildSummaryTable handles a page with no navigation sample", () => {
  const table = buildSummaryTable([
    {
      page: "/beta-docs/admin/users",
      cold: {
        ttfb: 100,
        dcl: 200,
        load: 300,
        lcp: 400,
        requestCount: 12,
        totalBytes: 1024,
        cache: "MISS",
      },
      nav: undefined,
    },
  ]);
  assert.deepEqual(table.rows[0].slice(-3), ["-", "-", "-"]);
});

test("buildComparisonTable pairs pages by index between two bases", () => {
  const base = [
    {
      page: "/beta-docs/admin/users",
      cold: { ttfb: 100, load: 300, lcp: 400 },
      nav: { durationMs: 150 },
    },
  ];
  const compare = [
    { page: "/docs/admin/users", cold: { ttfb: 50, load: 200, lcp: 250 }, nav: { durationMs: 90 } },
  ];
  const table = buildComparisonTable(base, compare, "beta", "classic");
  assert.deepEqual(table.headers, [
    "page",
    "beta ttfb",
    "classic ttfb",
    "beta load",
    "classic load",
    "beta lcp",
    "classic lcp",
    "beta nav ms",
    "classic nav ms",
  ]);
  assert.deepEqual(table.rows[0], [
    "/beta-docs/admin/users",
    "100ms",
    "50ms",
    "300ms",
    "200ms",
    "400ms",
    "250ms",
    "150ms",
    "90ms",
  ]);
});

test("buildComparisonTable tolerates a missing compare entry", () => {
  const base = [
    { page: "/beta-docs/admin/users", cold: { ttfb: 100, load: 300, lcp: 400 }, nav: undefined },
  ];
  const table = buildComparisonTable(base, [], "beta", "classic");
  assert.deepEqual(table.rows[0].slice(1), ["100ms", "-", "300ms", "-", "400ms", "-", "-", "-"]);
});
