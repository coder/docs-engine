import assert from "node:assert/strict";
import test from "node:test";
import { docsSource, pageFile } from "../test/source.js";
import { createBaseOptions } from "./base-options.js";
import { createDocsPage } from "./page.js";
import { createDocsSearchRoute } from "./search.js";

const source = docsSource([pageFile("a.md"), pageFile("b.md")]);

test("createDocsPage returns the route module shape", () => {
  const route = createDocsPage(source);
  assert.equal(typeof route.Page, "function");
  assert.equal(typeof route.generateStaticParams, "function");
  assert.equal(typeof route.generateMetadata, "function");
  assert.equal(route.dynamicParams, false);
});

test("createDocsPage.generateStaticParams delegates to source.generateParams", () => {
  const route = createDocsPage(source);
  assert.deepEqual(route.generateStaticParams(), source.generateParams());
  assert.deepEqual(route.generateStaticParams(), [{ slug: ["a"] }, { slug: ["b"] }]);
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
  const route = createDocsSearchRoute(source);
  assert.equal(typeof route.GET, "function");
  assert.equal(route.revalidate, false);
});
