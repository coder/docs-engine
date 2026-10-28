import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { canonicalUrl, seoMetadata, withSeoMetadata } from "./seo.js";

const SITE_URL = "https://coder.com/beta-docs";

const root: DocVersion = { id: "2.37", label: "v2.37", ref: "v2.37.0", latest: true };
const line: DocVersion = { id: "2.36", label: "v2.36", ref: "v2.36.4" };
const main: DocVersion = { id: "main", label: "main", ref: "main" };

test("canonicalUrl names the mainline page with a trailing slash", () => {
  assert.equal(canonicalUrl(SITE_URL, ["admin", "users"]), `${SITE_URL}/admin/users/`);
});

test("canonicalUrl names the home page as the site URL with a slash", () => {
  assert.equal(canonicalUrl(SITE_URL, []), `${SITE_URL}/`);
});

test("canonicalUrl tolerates a site URL that already ends in a slash", () => {
  assert.equal(canonicalUrl(`${SITE_URL}/`, ["admin"]), `${SITE_URL}/admin/`);
  assert.equal(canonicalUrl(`${SITE_URL}/`, []), `${SITE_URL}/`);
});

test("a root page is canonical to itself and stays indexable", () => {
  const metadata = seoMetadata(SITE_URL, { version: root, slug: ["admin", "users"] });
  assert.equal(metadata.robots, undefined);
  assert.deepEqual(metadata, {
    alternates: { canonical: `${SITE_URL}/admin/users/` },
  });
});

test("a released line's page is canonical to the mainline and noindex, follow", () => {
  const metadata = seoMetadata(SITE_URL, { version: line, slug: ["admin", "users"] });
  assert.deepEqual(metadata, {
    alternates: { canonical: `${SITE_URL}/admin/users/` },
    robots: { index: false, follow: true },
  });
});

test("main is treated like any other non-root version", () => {
  const metadata = seoMetadata(SITE_URL, { version: main, slug: ["install"] });
  assert.deepEqual(metadata, {
    alternates: { canonical: `${SITE_URL}/install/` },
    robots: { index: false, follow: true },
  });
});

test("a version's home page is canonical to the site home", () => {
  assert.equal(
    seoMetadata(SITE_URL, { version: line, slug: [] }).alternates?.canonical,
    `${SITE_URL}/`,
  );
  assert.equal(
    seoMetadata(SITE_URL, { version: root, slug: [] }).alternates?.canonical,
    `${SITE_URL}/`,
  );
});

test("without a site URL nothing is emitted, on any version", () => {
  assert.deepEqual(seoMetadata(undefined, { version: root, slug: ["admin"] }), {});
  assert.deepEqual(seoMetadata(undefined, { version: line, slug: ["admin"] }), {});
  assert.deepEqual(seoMetadata("", { version: main, slug: ["admin"] }), {});
});

test("a slug that resolved to no version gets nothing", () => {
  assert.deepEqual(seoMetadata(SITE_URL, undefined), {});
});

test("withSeoMetadata keeps the markdown twin beside the canonical", () => {
  const base = {
    title: "Users",
    alternates: { types: { "text/markdown": "/beta-docs/v2.36/admin/users.md" } },
  };
  const merged = withSeoMetadata(
    base,
    seoMetadata(SITE_URL, { version: line, slug: ["admin", "users"] }),
  );
  assert.equal(merged.title, "Users");
  assert.deepEqual(merged.alternates, {
    types: { "text/markdown": "/beta-docs/v2.36/admin/users.md" },
    canonical: `${SITE_URL}/admin/users/`,
  });
  assert.deepEqual(merged.robots, { index: false, follow: true });
});

test("withSeoMetadata with nothing to add returns the metadata as it was", () => {
  const base = { title: "Users", alternates: { types: { "text/markdown": "/admin/users.md" } } };
  assert.deepEqual(withSeoMetadata(base, {}), base);
});
