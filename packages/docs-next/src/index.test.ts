import assert from "node:assert/strict";
import test from "node:test";
import { createBaseOptions } from "./base-options.js";
import { createDocsPage } from "./page.js";
import { createDocsSearchRoute } from "./search.js";
import type { DocsSource } from "./types.js";

// A minimal stand-in for a Fumadocs loader output. The smoke test only checks
// how the factories wire a source, so the mock implements just the members the
// factories touch (`getPage`, `generateParams`, `pageTree`) and is cast to
// `DocsSource`. The factories are not run against a real Next runtime, so
// `Page`, `generateMetadata`, and the search `GET` are asserted to exist but
// never invoked.
const sentinelParams = [{ slug: ["a"] }, { slug: ["b"] }];

const mockSource = {
  getPage: () => undefined,
  generateParams: () => sentinelParams,
  pageTree: { name: "", children: [] },
} as unknown as DocsSource;

test("createDocsPage returns the route module shape", () => {
  const route = createDocsPage(mockSource);
  assert.equal(typeof route.Page, "function");
  assert.equal(typeof route.generateStaticParams, "function");
  assert.equal(typeof route.generateMetadata, "function");
  assert.equal(route.dynamicParams, false);
});

test("createDocsPage.generateStaticParams delegates to source.generateParams", () => {
  const route = createDocsPage(mockSource);
  // The factory must forward the loader's params verbatim (same array).
  assert.equal(route.generateStaticParams(), sentinelParams);
});

test("createBaseOptions returns the Coder nav defaults", () => {
  const opts = createBaseOptions();
  assert.ok(opts.nav, "expected a nav config");
  assert.equal(opts.githubUrl, undefined, "GitHub is one of the social links, not fumadocs' own");
  const github = opts.links?.[0];
  assert.equal(github?.type, "icon");
  assert.ok(github?.type === "icon" && github.url?.includes("coder/coder"));
});

test("createBaseOptions lets overrides win", () => {
  const opts = createBaseOptions({ links: [] });
  assert.deepEqual(opts.links, []);
});

test("createDocsSearchRoute returns a static GET handler", () => {
  const route = createDocsSearchRoute(mockSource);
  assert.equal(typeof route.GET, "function");
  assert.equal(route.revalidate, false);
});
