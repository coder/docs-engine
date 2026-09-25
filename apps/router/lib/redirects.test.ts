import assert from "node:assert/strict";
import test from "node:test";
import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import rules from "../redirects.json" with { type: "json" };
import { type DocsRedirect, docsRedirects } from "./redirects";
import cases from "./redirects.cases.json" with { type: "json" };

const MAX_HOPS = 10;

function redirectOnce(compiled: readonly DocsRedirect[], path: string): string | null {
  for (const rule of compiled) {
    const params = getPathMatch(rule.source, {
      strict: true,
      removeUnnamedParams: true,
      regexModifier: (regex) => modifyRouteRegex(regex),
    })(path);
    if (!params) continue;
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: false,
      destination: rule.destination,
      params,
      query: {},
    });
    const origin = parsedDestination.hostname
      ? `${parsedDestination.protocol}//${parsedDestination.hostname}`
      : "";
    return `${origin}${parsedDestination.pathname}${parsedDestination.hash ?? ""}`;
  }
  return null;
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
    "/beta-docs/ai-coder/ai-gateway/clients/mux",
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
