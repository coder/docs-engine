import assert from "node:assert/strict";
import test from "node:test";
import { versionSegment } from "@coder/docs-manifest/version-segment";
import { tryToParsePath } from "next/dist/lib/try-to-parse-path";
import rules from "../redirects.json" with { type: "json" };
import { type DocsRedirect, docsRedirects, redirectMatcher } from "./redirects";
import cases from "./redirects.cases.json" with { type: "json" };

const MAX_HOPS = 10;

const matchers = new WeakMap<readonly DocsRedirect[], ReturnType<typeof redirectMatcher>>();

function redirectOnce(compiled: readonly DocsRedirect[], path: string): string | null {
  let match = matchers.get(compiled);
  if (!match) matchers.set(compiled, (match = redirectMatcher(compiled)));
  return match(path)?.location ?? null;
}

function follow(compiled: readonly DocsRedirect[], path: string): string {
  let current = path;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const next = redirectOnce(compiled, current.split("#")[0]);
    if (next === null) return current;
    if (/^https?:\/\//.test(next)) return next;
    current = next;
  }
  throw new Error(`redirect loop from ${path}`);
}

const underBetaDocs = docsRedirects(rules, "/beta-docs");
const atRoot = docsRedirects(rules, "");
const toBetaDocs = (path: string) => path.replace(/^\/docs(?=\/|#|$)/, "/beta-docs");

test("every retired docs URL ends where coder.com's redirects sent it, with and without a trailing slash", () => {
  for (const { from, to } of cases) {
    assert.equal(follow(underBetaDocs, toBetaDocs(from)), toBetaDocs(to), from);
    const slashless = (path: string) => path.replace(/\/$/, "");
    assert.equal(
      slashless(follow(underBetaDocs, `${toBetaDocs(from)}/`)),
      slashless(toBetaDocs(to)),
      `${from}/`,
    );
  }
});

test("redirects follow the base path, and an empty base path serves them from the root", () => {
  assert.equal(follow(atRoot, "/admin/auth"), "/admin/users");
  assert.equal(follow(atRoot, "/v1"), "/");
  assert.equal(follow(underBetaDocs, "/beta-docs/v1"), "/beta-docs");
  assert.equal(follow(underBetaDocs, "/docs/admin/auth"), "/docs/admin/auth");
});

test("a live page and the router's own routes are never redirected", () => {
  for (const path of [
    "/beta-docs",
    "/beta-docs/",
    "/beta-docs/admin/users/",
    "/beta-docs/versions.json",
    "/beta-docs/@2.36/admin/auth",
    "/beta-docs/ai-coder/ai-gateway/clients/xum",
    "/beta-docs/templates",
    "/beta-docs/templates/open-in-coder",
    "/beta-docs/templates/troubleshooting",
    "/beta-docs/workspaces",
  ]) {
    assert.equal(redirectOnce(underBetaDocs, path), null, path);
  }
});

test("the contributing pages redirect on the mainline and main, but not on a release that still has them", () => {
  assert.equal(
    follow(underBetaDocs, "/beta-docs/@main/about/contributing/frontend/"),
    "https://github.com/coder/coder/blob/main/contributing/frontend.md",
  );
  assert.equal(redirectOnce(underBetaDocs, "/beta-docs/@2.36/about/contributing/frontend"), null);
});

const CODE_SERVER_PAGES = [
  "android",
  "CODE_OF_CONDUCT",
  "coder",
  "collaboration",
  "CONTRIBUTING",
  "FAQ",
  "guide",
  "helm",
  "install",
  "ios",
  "iPad",
  "ipad",
  "link",
  "MAINTAINING",
  "npm",
  "requirements",
  "SECURITY",
  "termux",
  "triage",
  "upgrade",
];

test("code-server's own pages are never redirected", () => {
  for (const path of [
    "/beta-docs/code-server",
    "/beta-docs/code-server.md",
    ...CODE_SERVER_PAGES.flatMap((page) => [
      `/beta-docs/code-server/${page}`,
      `/beta-docs/code-server/${page}.md`,
    ]),
  ]) {
    assert.equal(redirectOnce(underBetaDocs, path), null, path);
    assert.equal(redirectOnce(underBetaDocs, `${path}/`), null, `${path}/`);
  }
});

test("old code-server URLs answer with each rule's own status", () => {
  const match = redirectMatcher(underBetaDocs);
  for (const [path, location, status] of [
    ["/beta-docs/code-server/latest", "/beta-docs/code-server", 308],
    ["/beta-docs/code-server/main/FAQ", "/beta-docs/code-server/FAQ", 308],
    ["/beta-docs/code-server/v3/FAQ", "/beta-docs/code-server/FAQ", 307],
    ["/beta-docs/code-server/v4.106.3/FAQ", "/beta-docs/code-server/FAQ", 307],
    ["/beta-docs/code-server/@v4.106.3/FAQ", "/beta-docs/code-server/FAQ", 307],
    ["/beta-docs/v2.39/code-server/FAQ", "/beta-docs/code-server/FAQ", 307],
  ] as const) {
    assert.deepEqual(match(path), { location, status }, path);
  }
});

test("a code-server URL under any docs version segment goes to the unversioned page", () => {
  for (const id of ["2.39", "2.39.1", "main"]) {
    const path = `/beta-docs/${versionSegment(id)}/code-server/FAQ`;
    assert.equal(redirectOnce(underBetaDocs, path), "/beta-docs/code-server/FAQ", path);
  }
  for (const segment of ["v3", "latest", "@v2.39", "@release", "2.39"]) {
    const path = `/beta-docs/${segment}/code-server/FAQ`;
    assert.equal(redirectOnce(underBetaDocs, path), null, path);
  }
});

test("every rule is rooted at /docs, and on-site destinations stay on the docs", () => {
  assert.throws(
    () => docsRedirects([{ source: "/pricing", destination: "/docs", permanent: true }], ""),
    /source/,
  );
  assert.throws(
    () => docsRedirects([{ source: "/docs/a", destination: "/pricing", permanent: true }], ""),
    /destination/,
  );
});

test("a rule Next would read differently from the router's matcher is refused", () => {
  assert.doesNotThrow(() => docsRedirects(rules, "/beta-docs"));
  const extra = [
    { has: [{ type: "query", key: "x" }] },
    { missing: [{ type: "query", key: "x" }] },
    { basePath: false },
    { locale: false },
  ];
  for (const field of extra) {
    const rule = { source: "/docs/a", destination: "/docs/b", permanent: true, ...field };
    assert.throws(() => docsRedirects([rule as DocsRedirect], ""), /field/, Object.keys(field)[0]);
  }
  assert.throws(
    () => docsRedirects([{ source: "/docs/a", destination: "/docs/b?x=1", permanent: true }], ""),
    /query/,
  );
  assert.doesNotThrow(() =>
    docsRedirects(
      [{ source: "/docs/a", destination: "https://github.com/x?y=1", permanent: true }],
      "",
    ),
  );
});

test("every source parameter's pattern rejects a value that would produce an open redirect", () => {
  // Test what each pattern actually matches, not how it's spelled: a
  // blocklist on the pattern's characters misses escapes and classes that
  // still match "/" or a scheme-like value, such as `(\\S+)` or `([\\s\\S]+)`.
  const hostile = ["/", "/evil.example", "\\evil.example", "%2F", "a@b", "a%5Cb"];
  for (const rule of rules) {
    const { tokens, error } = tryToParsePath(rule.source);
    assert.equal(error, undefined, rule.source);
    for (const token of tokens ?? []) {
      if (typeof token === "string" || !token.name) continue;
      const re = new RegExp(`^(?:${token.pattern})$`);
      // An optional parameter's own pattern legitimately excludes the empty
      // string; its absence, not a hostile value, is what matches nothing.
      const values = token.modifier === "?" || token.modifier === "*" ? hostile : ["", ...hostile];
      for (const value of values) {
        assert.ok(
          !re.test(value),
          `${rule.source} :${token.name} matches ${JSON.stringify(value)}`,
        );
      }
    }
  }
});

test("absolute destinations name a fixed host, with parameters only in the path", () => {
  for (const rule of rules) {
    if (!/^https?:\/\//.test(rule.destination)) continue;
    const url = new URL(rule.destination);
    assert.equal(url.host, "github.com", rule.destination);
    assert.ok(!/[:(]/.test(url.origin.slice(url.protocol.length)), rule.destination);
  }
});

test("crafted paths cannot turn a redirect into a redirect off the docs", () => {
  const crafted = [
    "/coder-oss//evil.example",
    "/coder-oss/%2F%2Fevil.example",
    "/coder-oss/%5Cevil.example",
    "/coder-oss/\\evil.example",
    "/coder-oss/user@evil.example",
    "/contributing//evil.example",
    "/contributing/a%2F..%2F..%2Fevil",
    "/v2//evil.example",
    "/v2/latest//evil.example",
    "/networking//evil.example",
    "/networking/%2F%2Fevil.example",
    "/ai-coder/ai-bridge/user@evil.example",
    "/about/contributing/SECURITY@evil.example",
    "/@v2.34.1/evil/ai-coder/ai-bridge",
    "/code-server/latest//evil.example",
    "/code-server/v3//evil.example",
    "/code-server/v4.106.3//evil.example",
    "/code-server/@main//evil.example",
    "/code-server/@user@evil.example",
    "/v2.39/code-server//evil.example",
  ];
  for (const [compiled, basePath] of [
    [atRoot, ""],
    [underBetaDocs, "/beta-docs"],
  ] as const) {
    for (const path of crafted) {
      assert.equal(redirectOnce(compiled, `${basePath}${path}`), null, `${basePath}${path}`);
    }
  }
});
