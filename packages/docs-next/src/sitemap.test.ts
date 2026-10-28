import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { docsSource, pageFile } from "../test/source.js";
import {
  SITEMAP_CONTENT_TYPE,
  createSitemapRoute,
  lastModifiedFrom,
  renderSitemap,
} from "./sitemap.js";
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
  const urls = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ loc: `${SITE_URL}/p${i}/` }));
  assert.equal(locsOf(renderSitemap(urls(50_000))).length, 50_000);
  assert.throws(() => renderSitemap(urls(50_001)), /50,?000/);
});

test("URLs are escaped, so the document stays well-formed", () => {
  const url = "https://coder.com/docs/a&b/<c>/'d\"/";
  assert.deepEqual(locsOf(renderSitemap([{ loc: url }])), [url]);
});

/** Each `<url>`'s `loc` and its `lastmod`, or null when it has none. */
function lastmodsOf(xml: string): [string, string | null][] {
  return [...parse(xml).getElementsByTagNameNS(SITEMAP_NS, "url")].map((url) => {
    const lastmods = url.getElementsByTagNameNS(SITEMAP_NS, "lastmod");
    assert.ok(lastmods.length <= 1, "at most one lastmod per URL");
    return [
      url.getElementsByTagNameNS(SITEMAP_NS, "loc")[0]?.textContent ?? "",
      lastmods[0]?.textContent ?? null,
    ];
  });
}

test("each page carries its own lastmod, and a page with no known date carries none", async () => {
  const dates: Record<string, string> = {
    "": "2026-10-20T14:03:11-05:00",
    "admin/users": "2026-03-01T00:00:00Z",
  };
  const asked: string[] = [];
  const route = createSitemapRoute({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("/", [[], ["admin"], ["admin", "users"]]) : undefined),
    siteUrl: SITE_URL,
    lastModified: (versionId, slugs) => {
      asked.push(versionId);
      return dates[slugs.join("/")];
    },
  });
  assert.deepEqual(lastmodsOf(await (await route.GET()).text()), [
    ["https://coder.com/docs/", "2026-10-20T14:03:11-05:00"],
    ["https://coder.com/docs/admin/", null],
    ["https://coder.com/docs/admin/users/", "2026-03-01T00:00:00Z"],
  ]);
  assert.deepEqual(new Set(asked), new Set(["0.2"]), "dates are read for the root version only");
});

test("without a date source, no lastmod is claimed", async () => {
  const route = createSitemapRoute({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("/", [[], ["admin"]]) : undefined),
    siteUrl: SITE_URL,
  });
  assert.deepEqual(lastmodsOf(await (await route.GET()).text()), [
    ["https://coder.com/docs/", null],
    ["https://coder.com/docs/admin/", null],
  ]);
});

test("a lastmod that is not a W3C datetime with seconds and an offset fails the build", () => {
  for (const lastmod of ["2026-10-20", "2026-10-20T14:03:11", "yesterday", "</lastmod>"]) {
    assert.throws(
      () => renderSitemap([{ loc: SITE_URL, lastmod }]),
      /lastmod/,
      JSON.stringify(lastmod),
    );
  }
});

test("lastModifiedFrom reads a version's dates by route, and nothing from the prototype", () => {
  const lookup = lastModifiedFrom({ "0.2": { "": "2026-01-01T00:00:00Z", "admin/users": "x" } });
  assert.equal(lookup("0.2", []), "2026-01-01T00:00:00Z");
  assert.equal(lookup("0.2", ["admin", "users"]), "x");
  assert.equal(lookup("0.2", ["admin"]), undefined);
  assert.equal(lookup("0.2", ["constructor"]), undefined);
  assert.equal(lookup("0.1", []), undefined);
  assert.equal(lookup("toString", []), undefined);
});
