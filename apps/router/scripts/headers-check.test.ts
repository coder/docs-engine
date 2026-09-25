import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { contentTypeFor } from "../../docs/scripts/archive-layout-helpers.mjs";
import { responseHeadersFor } from "../lib/archive.js";
import {
  WIDENABLE,
  checkResponse,
  diffCsp,
  expectedFromArchiveSource,
  formatReport,
  headerTargets,
  parseCsp,
} from "./headers-check-lib.mjs";

const archiveSource = await readFile(new URL("../lib/archive.ts", import.meta.url), "utf8");
const expected = expectedFromArchiveSource(archiveSource);
const PAGE_CSP =
  "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
// What coder.com served on 2026-09-25: the router's policy plus its own
// frame-ancestors origins.
const CODER_COM_CSP = `${PAGE_CSP} https://help.coder.com https://coder.zendesk.com`;

function observed(status: number, headers: Record<string, string>) {
  return { status, headers: new Headers(headers) };
}

function productionLike(csp: string, extra: Record<string, string> = {}) {
  return observed(200, {
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    ...extra,
  });
}

const [page, , svg, markdown, llms] = headerTargets(contentTypeFor);

test("the expectations read from archive.ts are the headers the router sends", () => {
  const pageHeaders = responseHeadersFor("beta-docs/install/index.html", "text/html");
  const svgHeaders = responseHeadersFor("beta-docs/images/ide-icons.svg", "image/svg+xml");
  for (const [name, value] of Object.entries(expected.security)) {
    assert.equal(pageHeaders.get(name), value, name);
  }
  assert.equal(expected.security["content-security-policy"], PAGE_CSP);
  assert.equal(svgHeaders.get("content-security-policy"), expected.svgCsp);
  assert.equal(svgHeaders.get("x-content-type-options"), "nosniff");
});

test("expectedFromArchiveSource joins split string literals and refuses a missing map", () => {
  const source = `
const SECURITY: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "content-security-policy":
    "script-src 'self'; " +
    "object-src 'none'",
};
const SVG_CSP = "sandbox";`;
  assert.deepEqual(expectedFromArchiveSource(source), {
    security: {
      "x-content-type-options": "nosniff",
      "content-security-policy": "script-src 'self'; object-src 'none'",
    },
    svgCsp: "sandbox",
  });
  assert.throws(() => expectedFromArchiveSource("const SVG_CSP = 'sandbox';"), /SECURITY/);
  assert.throws(
    () => expectedFromArchiveSource(`const SECURITY = { "x-content-type-options": "nosniff" };`),
    /SVG_CSP/,
  );
});

test("parseCsp lowercases directive names and ignores empty parts and repeats", () => {
  const parsed = parseCsp(" Script-Src 'self'  'unsafe-inline' ;; object-src 'none'; script-src *");
  assert.deepEqual([...parsed.keys()], ["script-src", "object-src"]);
  assert.deepEqual([...(parsed.get("script-src") ?? [])], ["'self'", "'unsafe-inline'"]);
});

test("diffCsp compares directive sets, not strings", () => {
  const reordered =
    "frame-ancestors 'self';object-src 'none' ; base-uri 'self'; form-action 'self'; script-src 'unsafe-inline' 'self';";
  assert.deepEqual(diffCsp(PAGE_CSP, reordered), []);
});

test("diffCsp reports a dropped directive, a missing source, and an extra directive", () => {
  const drifted =
    "script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; default-src *";
  assert.deepEqual(diffCsp(PAGE_CSP, drifted), [
    "- script-src: missing 'unsafe-inline'",
    "- object-src 'none'   (directive missing)",
    "+ default-src *   (directive not expected)",
  ]);
  assert.deepEqual(diffCsp(PAGE_CSP, null), ["Content-Security-Policy header is missing"]);
});

test("diffCsp lets coder.com widen frame-ancestors but not drop 'self' from it", () => {
  assert.deepEqual(diffCsp(PAGE_CSP, CODER_COM_CSP, { widenable: WIDENABLE }), []);
  assert.deepEqual(diffCsp(PAGE_CSP, CODER_COM_CSP), [
    "+ frame-ancestors: extra https://help.coder.com https://coder.zendesk.com",
  ]);
  const withoutSelf = PAGE_CSP.replace(
    "frame-ancestors 'self'",
    "frame-ancestors https://a.example",
  );
  assert.deepEqual(diffCsp(PAGE_CSP, withoutSelf, { widenable: WIDENABLE }), [
    "- frame-ancestors: missing 'self'",
  ]);
});

test("headerTargets takes the Markdown and llms.txt types from the publish step", () => {
  assert.equal(markdown.contentType, "text/markdown; charset=utf-8");
  assert.equal(llms.contentType, "text/plain; charset=utf-8");
  assert.deepEqual(
    headerTargets(contentTypeFor).map((target) => target.kind),
    ["page", "page", "svg", "text", "text"],
  );
});

test("checkResponse passes what production serves today", () => {
  assert.deepEqual(checkResponse(page, productionLike(CODER_COM_CSP), expected), []);
  assert.deepEqual(
    checkResponse(svg, productionLike("sandbox; frame-ancestors 'self'"), expected),
    [],
  );
  const md = productionLike(CODER_COM_CSP, { "content-type": "text/markdown;charset=UTF-8" });
  assert.deepEqual(checkResponse(markdown, md, expected), []);
});

test("checkResponse fails a page whose CSP drifted, and shows both policies", () => {
  const drifted = "script-src 'self' 'unsafe-inline'; frame-ancestors 'self'";
  const problems = checkResponse(page, productionLike(drifted), expected);
  assert.equal(problems[0], "Content-Security-Policy differs from the router's");
  assert.equal(problems[1], `  expected: ${PAGE_CSP}`);
  assert.equal(problems[2], `  served:   ${drifted}`);
  assert.ok(problems.includes("  - object-src 'none'   (directive missing)"));
});

test("checkResponse fails an SVG without sandbox and a response without nosniff", () => {
  const unsandboxed = productionLike(CODER_COM_CSP);
  const problems = checkResponse(svg, unsandboxed, expected);
  assert.ok(problems.includes("SVG is served without the CSP `sandbox` directive"));
  // The SVG policy is not widenable: coder.com's page policy is wrong there.
  assert.ok(problems.includes("Content-Security-Policy differs from the router's"));

  const sniffable = observed(200, {
    "content-security-policy": PAGE_CSP,
    "referrer-policy": "strict-origin-when-cross-origin",
  });
  assert.deepEqual(checkResponse(page, sniffable, expected), [
    'x-content-type-options: expected "nosniff", served "(none)"',
  ]);
});

test("checkResponse fails a wrong text content type and a redirect", () => {
  const html = productionLike(CODER_COM_CSP, { "content-type": "text/html; charset=utf-8" });
  assert.deepEqual(checkResponse(llms, html, expected), [
    'content-type: expected "text/plain; charset=utf-8", served "text/html; charset=utf-8"',
  ]);
  const redirect = observed(308, {
    "content-security-policy": CODER_COM_CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  });
  assert.deepEqual(checkResponse(page, redirect, expected), ["status 308, expected 200"]);
});

test("formatReport marks each URL and ends with a verdict", () => {
  const report = formatReport([
    { url: "https://x/", target: page, problems: [] },
    {
      url: "https://x/a.svg",
      target: svg,
      problems: ["SVG is served without the CSP `sandbox` directive"],
    },
  ]);
  assert.equal(
    report,
    [
      "ok   home page https://x/",
      "FAIL corpus SVG https://x/a.svg",
      "       SVG is served without the CSP `sandbox` directive",
      "1 of 2 URLs drifted from the router's headers.",
    ].join("\n"),
  );
  assert.equal(
    formatReport([{ url: "https://x/", target: page, problems: [] }])
      .split("\n")
      .at(-1),
    "All 1 URLs carry the router's headers.",
  );
});
