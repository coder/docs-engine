// Helpers for headers-check.mjs; nothing here touches the network.
import { objectPath } from "@coder/docs-manifest";
import { contentTypeFor } from "../../docs/scripts/archive-layout-helpers.mjs";
import { responseHeadersFor } from "../lib/archive.js";

/**
 * A CSP header as directive name (lowercased) → set of source expressions.
 *
 * @param {string} value
 * @returns {Map<string, Set<string>>}
 */
export function parseCsp(value) {
  const directives = new Map();
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    const key = name.toLowerCase();
    // Browsers ignore a repeated directive.
    if (!directives.has(key)) directives.set(key, new Set(sources));
  }
  return directives;
}

/** Directives coder.com may add sources to (its own frame-ancestors origins) but not remove any from. */
export const WIDENABLE = new Set(["frame-ancestors"]);

/** A wildcard or scheme-only source, which would let any origin frame the page. */
const BROAD_SOURCE = /^(\*|[a-z][a-z0-9+.-]*:)$/i;

/**
 * One line per difference between two policies' directive sets; empty when they match.
 *
 * @param {string} expected
 * @param {string | null} actual
 * @param {{ widenable?: Set<string> }} [options]
 * @returns {string[]}
 */
export function diffCsp(expected, actual, { widenable = new Set() } = {}) {
  if (actual === null) return ["Content-Security-Policy header is missing"];
  const want = parseCsp(expected);
  const got = parseCsp(actual);
  const problems = [];
  for (const [name, sources] of want) {
    const served = got.get(name);
    if (!served) {
      problems.push(`- ${[name, ...sources].join(" ")}   (directive missing)`);
      continue;
    }
    const missing = [...sources].filter((source) => !served.has(source));
    const extra = [...served].filter((source) => !sources.has(source));
    if (missing.length) problems.push(`- ${name}: missing ${missing.join(" ")}`);
    if (extra.length && widenable.has(name)) {
      const broad = extra.filter((source) => BROAD_SOURCE.test(source) || source.startsWith("*."));
      if (broad.length) problems.push(`+ ${name}: overly broad ${broad.join(" ")}`);
    } else if (extra.length) {
      problems.push(`+ ${name}: extra ${extra.join(" ")}`);
    }
  }
  for (const [name, sources] of got) {
    if (!want.has(name))
      problems.push(`+ ${[name, ...sources].join(" ")}   (directive not expected)`);
  }
  return problems;
}

/**
 * @param {string | null} value
 */
function normalizeContentType(value) {
  return (value ?? "")
    .split(";")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .join("; ");
}

/** Cache rules are rewritten by each edge in front of the router, so they are not compared. */
const NOT_COMPARED = new Set(["cache-control", "cdn-cache-control"]);

/**
 * @typedef {{ label: string, path: string }} Target
 * @typedef {{ status: number, headers: { get(name: string): string | null } }} Observed
 */

/** @type {Target[]} The URLs the check fetches, relative to the docs base. */
export const TARGETS = [
  { label: "home page", path: "/" },
  { label: "deeper page", path: "/install" },
  // A corpus image from coder/coder's docs/images/, not an engine asset.
  { label: "corpus SVG", path: "/images/ide-icons.svg" },
  // Every other target has a lower-case extension, so this is the only one
  // that would catch a case-sensitivity drift in coder.com's own SVG rule.
  { label: "corpus PNG (upper-case extension)", path: "/images/admin/secret-metadata.PNG" },
  { label: "Markdown twin", path: "/install.md" },
  { label: "llms.txt", path: "/llms.txt" },
];

/**
 * The headers the router sends for a request path, from its own `responseHeadersFor`.
 *
 * @param {string} pathname - the request path, including the docs base path
 * @returns {Record<string, string>}
 */
export function expectedHeadersFor(pathname) {
  const { key } = objectPath(pathname);
  const headers = responseHeadersFor(key, contentTypeFor(key));
  return Object.fromEntries([...headers].filter(([name]) => !NOT_COMPARED.has(name)));
}

/**
 * Every way one response differs from the headers the router sends for it.
 *
 * @param {Observed} response
 * @param {Record<string, string>} expected
 * @returns {string[]}
 */
export function checkResponse(response, expected) {
  const problems = [];
  if (response.status !== 200) problems.push(`status ${response.status}, expected 200`);
  for (const [name, value] of Object.entries(expected)) {
    const served = response.headers.get(name);
    if (name === "content-security-policy") {
      const diff = diffCsp(value, served, { widenable: WIDENABLE });
      if (diff.length) {
        problems.push(
          "Content-Security-Policy differs from the router's",
          `  expected: ${value}`,
          `  served:   ${served ?? "(none)"}`,
          ...diff.map((line) => `  ${line}`),
        );
      }
      continue;
    }
    const same =
      name === "content-type"
        ? normalizeContentType(served) === normalizeContentType(value)
        : (served ?? "").trim().toLowerCase() === value.toLowerCase();
    if (!same) problems.push(`${name}: expected "${value}", served "${served ?? "(none)"}"`);
  }
  return problems;
}

/**
 * One `ok`/`FAIL` line per URL with its diff beneath, then a verdict.
 *
 * @param {{ url: string, target: Target, problems: string[] }[]} results
 */
export function formatReport(results) {
  const lines = [];
  for (const { url, target, problems } of results) {
    lines.push(`${problems.length ? "FAIL" : "ok  "} ${target.label} ${url}`);
    for (const problem of problems) lines.push(`       ${problem}`);
  }
  const failed = results.filter((result) => result.problems.length).length;
  lines.push(
    failed
      ? `${failed} of ${results.length} URLs drifted from the router's headers.`
      : `All ${results.length} URLs carry the router's headers.`,
  );
  return lines.join("\n");
}
