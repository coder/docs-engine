import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { docsSource, pageFile } from "../test/source.js";
import { SITEMAP_CONTENT_TYPE, createSitemapRoute, renderSitemap } from "./sitemap.js";
import type { DocsSource } from "./types.js";

const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
const SITE_URL = "https://coder.com/docs";

function sourceOf(baseUrl: string, slugs: string[][]): DocsSource {
  return docsSource(
    slugs.map((slug) => pageFile(slug.length > 0 ? `${slug.join("/")}.md` : "index.md")),
    baseUrl,
  );
}

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  assert.equal(doc.getElementsByTagName("parsererror").length, 0, `not well-formed XML:\n${xml}`);
  return doc;
}

function locsOf(xml: string): string[] {
  const doc = parse(xml);
  assert.equal(doc.documentElement.localName, "urlset");
  assert.equal(doc.documentElement.namespaceURI, SITEMAP_NS);
  return [...doc.getElementsByTagNameNS(SITEMAP_NS, "url")].map(
    (url) => url.getElementsByTagNameNS(SITEMAP_NS, "loc")[0]?.textContent ?? "",
  );
}

const versions: DocVersion[] = [
  { id: "0.2", label: "v0.2", ref: "release/0.2", latest: true },
  { id: "0.1", label: "v0.1", ref: "release/0.1" },
  { id: "main", label: "main", ref: "main" },
];

test("the sitemap lists the root version's pages at their canonical, unprefixed URLs", async () => {
  const sources: Record<string, DocsSource> = {
    "0.2": sourceOf("/", [["admin", "users"], [], ["admin"]]),
    "0.1": sourceOf("/v0.1", [[], ["old-page"]]),
    main: sourceOf("/@main", [[], ["admin"], ["unreleased"]]),
  };
  const route = createSitemapRoute({ versions, source: (id) => sources[id], siteUrl: SITE_URL });
  const response = await route.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), SITEMAP_CONTENT_TYPE);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(locsOf(await response.text()), [
    "https://coder.com/docs/",
    "https://coder.com/docs/admin/",
    "https://coder.com/docs/admin/users/",
  ]);
});

test("a site URL with a trailing slash yields the same URLs", async () => {
  const route = createSitemapRoute({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("/", [[], ["admin"]]) : undefined),
    siteUrl: `${SITE_URL}/`,
  });
  assert.deepEqual(locsOf(await (await route.GET()).text()), [
    "https://coder.com/docs/",
    "https://coder.com/docs/admin/",
  ]);
});

test("a build that compiled no root version, or knows no site URL, emits an empty urlset", async () => {
  const nonRootPass = createSitemapRoute({
    versions,
    source: (id) => (id === "0.1" ? sourceOf("/v0.1", [[], ["admin"]]) : undefined),
    siteUrl: SITE_URL,
  });
  const noSiteUrl = createSitemapRoute({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("/", [[], ["admin"]]) : undefined),
    siteUrl: undefined,
  });
  for (const route of [nonRootPass, noSiteUrl]) {
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), SITEMAP_CONTENT_TYPE);
    assert.deepEqual(locsOf(await response.text()), []);
  }
});

// A publisher's non-root build has a single version and no `latest` at all.
test("a build whose only version is not the root emits an empty urlset", async () => {
  const route = createSitemapRoute({
    versions: [{ id: "0.1", label: "v0.1", ref: "release/0.1" }],
    source: () => sourceOf("/v0.1", [[], ["admin"]]),
    siteUrl: SITE_URL,
  });
  assert.deepEqual(locsOf(await (await route.GET()).text()), []);
});

test("a sitemap holds at most the protocol's 50,000 URLs, and a larger one fails the build", async () => {
  const urls = (count: number) => Array.from({ length: count }, (_, i) => `${SITE_URL}/p${i}/`);
  assert.equal(locsOf(renderSitemap(urls(50_000))).length, 50_000);
  assert.throws(() => renderSitemap(urls(50_001)), /50,?000/);
});

test("URLs are escaped, so the document stays well-formed", () => {
  const url = "https://coder.com/docs/a&b/<c>/'d\"/";
  assert.deepEqual(locsOf(renderSitemap([url])), [url]);
});

test("no lastmod is claimed: the build has no per-page modification time", () => {
  const doc = parse(renderSitemap(["https://coder.com/docs/"]));
  assert.equal(doc.getElementsByTagNameNS(SITEMAP_NS, "lastmod").length, 0);
});
