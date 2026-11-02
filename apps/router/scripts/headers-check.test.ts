import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { docsContentSecurityPolicy } from "@coder/docs-config";
import {
  TARGETS,
  WIDENABLE,
  checkResponse,
  diffCsp,
  expectedHeadersFor,
  formatReport,
  parseCsp,
} from "./headers-check-lib.mjs";

const PAGE_CSP =
  "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
// The frame-ancestors origins coder.com appended on 2026-09-25.
const CODER_COM_ORIGINS = "https://help.coder.com https://coder.zendesk.com";

const page = expectedHeadersFor("/beta-docs/install");
const svg = expectedHeadersFor("/beta-docs/images/ide-icons.svg");
const markdown = expectedHeadersFor("/beta-docs/install.md");
const llms = expectedHeadersFor("/beta-docs/llms.txt");

function observed(status: number, headers: Record<string, string>) {
  return { status, headers: new Headers(headers) };
}

/** What production serves when it matches the router: its headers, with coder.com's frame-ancestors. */
function servedAsRouter(expected: Record<string, string>, override: Record<string, string> = {}) {
  const csp = expected["content-security-policy"] ?? "";
  const widened = csp.replace(
    "frame-ancestors 'self'",
    `frame-ancestors 'self' ${CODER_COM_ORIGINS}`,
  );
  return observed(200, { ...expected, "content-security-policy": widened, ...override });
}

test("expectedHeadersFor asks the router, and leaves out the cache rules", () => {
  assert.equal(page["content-security-policy"], PAGE_CSP);
  assert.equal(page["x-content-type-options"], "nosniff");
  assert.equal(page["content-type"], "text/html; charset=utf-8");
  assert.equal(page["cache-control"], undefined);
  assert.equal(page["cdn-cache-control"], undefined);
  assert.ok(parseCsp(svg["content-security-policy"] ?? "").has("sandbox"));
  assert.equal(markdown["content-type"], "text/markdown; charset=utf-8");
  assert.equal(llms["content-type"], "text/plain; charset=utf-8");
  assert.deepEqual(
    TARGETS.map((target) => target.path),
    [
      "/",
      "/install",
      "/images/ide-icons.svg",
      "/images/admin/secret-metadata.PNG",
      "/install.md",
      "/llms.txt",
    ],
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
  const widened = `${PAGE_CSP} ${CODER_COM_ORIGINS}`;
  assert.deepEqual(diffCsp(PAGE_CSP, widened, { widenable: WIDENABLE }), []);
  assert.deepEqual(diffCsp(PAGE_CSP, widened), [`+ frame-ancestors: extra ${CODER_COM_ORIGINS}`]);
  const withoutSelf = PAGE_CSP.replace(
    "frame-ancestors 'self'",
    "frame-ancestors https://a.example",
  );
  assert.deepEqual(diffCsp(PAGE_CSP, withoutSelf, { widenable: WIDENABLE }), [
    "- frame-ancestors: missing 'self'",
  ]);
});

test("diffCsp rejects a wildcard or scheme-only frame-ancestors widening", () => {
  const wildcard = PAGE_CSP.replace("frame-ancestors 'self'", "frame-ancestors 'self' *");
  assert.deepEqual(diffCsp(PAGE_CSP, wildcard, { widenable: WIDENABLE }), [
    "+ frame-ancestors: overly broad *",
  ]);
  const scheme = PAGE_CSP.replace("frame-ancestors 'self'", "frame-ancestors 'self' https:");
  assert.deepEqual(diffCsp(PAGE_CSP, scheme, { widenable: WIDENABLE }), [
    "+ frame-ancestors: overly broad https:",
  ]);
  const subdomainWildcard = PAGE_CSP.replace(
    "frame-ancestors 'self'",
    "frame-ancestors 'self' *.example.com",
  );
  assert.deepEqual(diffCsp(PAGE_CSP, subdomainWildcard, { widenable: WIDENABLE }), [
    "+ frame-ancestors: overly broad *.example.com",
  ]);
  // A specific origin still widens cleanly.
  assert.deepEqual(
    diffCsp(PAGE_CSP, `${PAGE_CSP} ${CODER_COM_ORIGINS}`, { widenable: WIDENABLE }),
    [],
  );
});

test("checkResponse passes what production serves today", () => {
  for (const expected of [page, svg, markdown, llms]) {
    assert.deepEqual(checkResponse(servedAsRouter(expected), expected), []);
  }
  const md = servedAsRouter(markdown, { "content-type": "text/markdown;charset=UTF-8" });
  assert.deepEqual(checkResponse(md, markdown), []);
});

test("checkResponse fails a page whose CSP drifted, and shows both policies", () => {
  const drifted = "script-src 'self' 'unsafe-inline'; frame-ancestors 'self'";
  const problems = checkResponse(
    servedAsRouter(page, { "content-security-policy": drifted }),
    page,
  );
  assert.equal(problems[0], "Content-Security-Policy differs from the router's");
  assert.equal(problems[1], `  expected: ${PAGE_CSP}`);
  assert.equal(problems[2], `  served:   ${drifted}`);
  assert.ok(problems.includes("  - object-src 'none'   (directive missing)"));
});

test("checkResponse fails an SVG served with the page policy, which has no sandbox", () => {
  const unsandboxed = servedAsRouter(svg, {
    "content-security-policy": `${PAGE_CSP} ${CODER_COM_ORIGINS}`,
  });
  const problems = checkResponse(unsandboxed, svg);
  assert.ok(problems.includes("  - sandbox   (directive missing)"));
});

test("checkResponse fails a response without nosniff", () => {
  const { "x-content-type-options": _, ...sniffable } = page;
  assert.deepEqual(checkResponse(observed(200, sniffable), page), [
    'x-content-type-options: expected "nosniff", served "(none)"',
  ]);
});

test("checkResponse fails a wrong text content type and a redirect", () => {
  const html = servedAsRouter(llms, { "content-type": "text/html; charset=utf-8" });
  assert.deepEqual(checkResponse(html, llms), [
    'content-type: expected "text/plain; charset=utf-8", served "text/html; charset=utf-8"',
  ]);
  const redirect = { ...servedAsRouter(page), status: 308 };
  assert.deepEqual(checkResponse(redirect, page), ["status 308, expected 200"]);
});

test("formatReport marks each URL and ends with a verdict", () => {
  const [home, , image] = TARGETS;
  const report = formatReport([
    { url: "https://x/", target: home, problems: [] },
    { url: "https://x/a.svg", target: image, problems: ["status 404, expected 200"] },
  ]);
  assert.equal(
    report,
    [
      "ok   home page https://x/",
      "FAIL corpus SVG https://x/a.svg",
      "       status 404, expected 200",
      "1 of 2 URLs drifted from the router's headers.",
    ].join("\n"),
  );
  assert.equal(
    formatReport([{ url: "https://x/", target: home, problems: [] }])
      .split("\n")
      .at(-1),
    "All 1 URLs carry the router's headers.",
  );
});

test("the scheduled check expects the analytics policy whenever the publisher builds with analytics", async () => {
  const workflow = await readFile(
    new URL("../../../.github/workflows/security.yml", import.meta.url),
    "utf8",
  );
  const step = workflow.split(/\n(?= {6}- )/).find((block) => block.includes("headers:check"));
  assert.ok(step, "no step runs headers:check");
  assert.match(step, /\n {10}DOCS_ANALYTICS: \$\{\{ steps\.site\.outputs\.analytics \}\}\n/);
  const choose = workflow.split(/\n(?= {6}- )/).find((block) => block.includes("id: site\n"));
  assert.ok(choose, "no step chooses the site");
  assert.match(choose, /\n {8}run: node scripts\/publish\/sites\.mjs\n/);
});

test("expectedHeadersFor follows DOCS_ANALYTICS for pages only", () => {
  const saved = process.env.DOCS_ANALYTICS;
  process.env.DOCS_ANALYTICS = "1";
  try {
    assert.equal(
      expectedHeadersFor("/beta-docs/install")["content-security-policy"],
      docsContentSecurityPolicy({ analytics: true }),
    );
    assert.equal(
      expectedHeadersFor("/beta-docs/images/ide-icons.svg")["content-security-policy"],
      svg["content-security-policy"],
    );
  } finally {
    if (saved === undefined) delete process.env.DOCS_ANALYTICS;
    else process.env.DOCS_ANALYTICS = saved;
  }
});
