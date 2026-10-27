import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasUnsafePathSegment,
  isUnsafePathSegment,
  normalizeConfiguredBasePath,
  siteOriginFor,
} from "./path-safety.js";

test("isUnsafePathSegment catches relative segments and escaped separators", () => {
  for (const segment of [".", "..", "%2e", "%2E%2E", "a%2fb", "a%5cb", "..%2f", "%2e."]) {
    assert.equal(isUnsafePathSegment(segment), true, `accepted ${segment}`);
  }
});

test("isUnsafePathSegment catches a literal backslash, not only its %5c spelling", () => {
  // Nothing has to decode anything for a consumer that treats `\` as a
  // separator to read it as one.
  assert.equal(isUnsafePathSegment("a\\..\\b"), true);
  assert.equal(isUnsafePathSegment("\\"), true);
});

test("isUnsafePathSegment leaves ordinary segments alone", () => {
  for (const segment of ["beta-docs", "docs.beta", "....", "@2.36", "index.html", "50%25off"]) {
    assert.equal(isUnsafePathSegment(segment), false, `rejected ${segment}`);
  }
});

test("a percent sign survives in a request path, so an escaped page name still resolves", () => {
  // route.ts already contemplates `/50%off/index.html`; rejecting `%25` here
  // would 404 it. Configured base paths get the stricter allowlist instead.
  assert.equal(hasUnsafePathSegment("/50%25off/index.html"), false);
  assert.equal(hasUnsafePathSegment("/beta-docs/@2.36/admin/index.html"), false);
  assert.equal(hasUnsafePathSegment("/beta-docs/..%2f..%2fetc"), true);
  assert.equal(hasUnsafePathSegment("/a/../b"), true);
});

test("normalizeConfiguredBasePath accepts empty and plain paths, trimming one trailing slash", () => {
  assert.equal(normalizeConfiguredBasePath(undefined, "X"), "");
  assert.equal(normalizeConfiguredBasePath("", "X"), "");
  assert.equal(normalizeConfiguredBasePath("/beta-docs", "X"), "/beta-docs");
  assert.equal(normalizeConfiguredBasePath("/beta-docs/", "X"), "/beta-docs");
  assert.equal(normalizeConfiguredBasePath("/docs.beta/v2", "X"), "/docs.beta/v2");
  assert.equal(normalizeConfiguredBasePath("/....", "X"), "/....");
});

test("normalizeConfiguredBasePath names the fault it found, using the caller's label", () => {
  assert.throws(
    () => normalizeConfiguredBasePath("beta-docs", "DOCS_BASE_PATH"),
    /DOCS_BASE_PATH needs a leading slash/,
  );
  assert.throws(() => normalizeConfiguredBasePath("/a//b", "DOCS_BASE_PATH"), /empty segment/);
  assert.throws(
    () => normalizeConfiguredBasePath("/a?x", "router base path"),
    /router base path cannot carry a query/,
  );
  assert.throws(() => normalizeConfiguredBasePath("/a#x", "X"), /query or fragment/);
  assert.throws(() => normalizeConfiguredBasePath("/a/../b", "X"), /traversal segment/);
  assert.throws(() => normalizeConfiguredBasePath("/%2e%2e", "X"), /traversal segment/);
});

test("a configured base path rejects every percent sign, so re-encoding cannot be enumerated", () => {
  // A denylist of known escapes cannot cover double encoding or overlong
  // forms: `%252e` decodes to `%2e` and then to `.`. Nothing legitimate puts
  // a percent sign in a base path, so the allowlist removes the whole family.
  for (const value of ["/%252e%252e", "/a/%252e/b", "/%c0%ae%c0%ae", "/a/%2541/b"]) {
    assert.throws(
      () => normalizeConfiguredBasePath(value, "X"),
      /X has a segment outside|traversal segment/,
      `accepted ${value}`,
    );
  }
});

test("a configured base path rejects characters a URL would have to escape", () => {
  for (const value of ["/beta docs", "/a\tb", "/beta+docs", "/\u0000", "/a:b", "/caf\u00e9"]) {
    assert.throws(
      () => normalizeConfiguredBasePath(value, "X"),
      /outside \[A-Za-z0-9\._-\]/,
      `accepted ${value}`,
    );
  }
});

test("a configured base path rejects a literal backslash", () => {
  assert.throws(() => normalizeConfiguredBasePath("/a\\..\\b", "X"), /traversal segment/);
});

test("siteOriginFor returns the origin when the site URL's path is the base path", () => {
  assert.equal(siteOriginFor("https://coder.com/beta-docs", "/beta-docs"), "https://coder.com");
  assert.equal(siteOriginFor("https://coder.com/beta-docs/", "/beta-docs/"), "https://coder.com");
  assert.equal(siteOriginFor("https://coder.com/docs", "/docs"), "https://coder.com");
  assert.equal(siteOriginFor("https://example.test", ""), "https://example.test");
  assert.equal(siteOriginFor("https://example.test/", undefined), "https://example.test");
});

test("siteOriginFor refuses a site URL whose path disagrees with the base path", () => {
  assert.throws(
    () => siteOriginFor("https://coder.com/beta-docs", "/docs"),
    /DOCS_SITE_URL path \/beta-docs does not match DOCS_BASE_PATH \/docs/,
  );
  assert.throws(() => siteOriginFor("https://coder.com/docs", "/beta-docs"), /does not match/);
  assert.throws(() => siteOriginFor("https://coder.com", "/docs"), /does not match/);
  assert.throws(() => siteOriginFor("https://coder.com/docs/v2", "/docs"), /does not match/);
});

test("siteOriginFor refuses an unset, malformed, or unsafe site URL", () => {
  assert.throws(() => siteOriginFor(undefined, "/docs"), /DOCS_SITE_URL must be set/);
  assert.throws(() => siteOriginFor("", "/docs"), /DOCS_SITE_URL must be set/);
  assert.throws(() => siteOriginFor("coder.com/docs", "/docs"), /not an absolute URL/);
  assert.throws(() => siteOriginFor("http://coder.com/docs", "/docs"), /https/);
  assert.throws(() => siteOriginFor("https://coder.com/docs?x=1", "/docs"), /query or fragment/);
  assert.throws(() => siteOriginFor("https://coder.com/docs#top", "/docs"), /query or fragment/);
  assert.throws(() => siteOriginFor("https://u:p@coder.com/docs", "/docs"), /credentials/);
  assert.throws(() => siteOriginFor("https://coder.com/a%2e%2e/docs", "/docs"), /DOCS_SITE_URL/);
  assert.throws(
    () => siteOriginFor("https://coder.com/docs", "docs"),
    /DOCS_BASE_PATH needs a leading slash/,
  );
});
