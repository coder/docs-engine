import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import type { DocsSource } from "./types.js";
import { createVersionedDocs } from "./versioned.js";

const versions: DocVersion[] = [
  { id: "2.20", label: "2.20", ref: "v2.20.1", latest: true },
  { id: "2.19", label: "2.19", ref: "v2.19.4" },
];

// Minimal Fumadocs loader stand-ins: only the members the factory touches
// (`generateParams`, `getPage`, `pageTree`), cast to `DocsSource`. The factory
// is not run against a real Next runtime, so `Page`/`generateMetadata` are only
// asserted to exist.
function mockSource(params: { slug: string[] }[]): DocsSource {
  return {
    getPage: () => undefined,
    generateParams: () => params,
    pageTree: { name: "", children: [] },
  } as unknown as DocsSource;
}

const sources: Record<string, DocsSource> = {
  "2.20": mockSource([{ slug: [] }, { slug: ["admin"] }]),
  "2.19": mockSource([{ slug: [] }, { slug: ["guide"] }]),
};

test("createVersionedDocs returns the route module shape and is static by default", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id] });
  assert.equal(typeof route.Page, "function");
  assert.equal(typeof route.generateStaticParams, "function");
  assert.equal(typeof route.generateMetadata, "function");
  assert.equal(route.dynamicParams, false);
});

test("generateStaticParams leaves mainline at the root and prefixes other versions", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id] });
  const params = route.generateStaticParams().map((param) => param.slug.join("/"));
  assert.ok(params.includes("")); // mainline home, unprefixed
  assert.ok(params.includes("admin")); // mainline page, unprefixed
  assert.ok(params.includes("@2.19")); // tag home, prefixed
  assert.ok(params.includes("@2.19/guide")); // tag page, prefixed
});

test("a page's metadata links its markdown twin under the version's own prefix", async () => {
  const page = { slugs: ["guide"], data: { title: "Guide", description: "Get started." } };
  const withPage = (id: string) =>
    ({ ...sources[id], getPage: () => page }) as unknown as DocsSource;
  const route = createVersionedDocs({
    versions,
    source: withPage,
    assetBasePath: "/beta-docs",
  });
  const archived = await route.generateMetadata({
    params: Promise.resolve({ slug: ["@2.19", "guide"] }),
  });
  assert.equal(archived.alternates?.types?.["text/markdown"], "/beta-docs/@2.19/guide.md");
  // The root-served version keeps the unprefixed URL its pages have.
  const latest = await route.generateMetadata({ params: Promise.resolve({ slug: ["guide"] }) });
  assert.equal(latest.alternates?.types?.["text/markdown"], "/beta-docs/guide.md");
});

test("server mode enables dynamicParams for on-demand refs", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id], mode: "server" });
  assert.equal(route.dynamicParams, true);
});
