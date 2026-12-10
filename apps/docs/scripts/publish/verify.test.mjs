import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  checkAssetPrefix,
  checkSitemap,
  expectedPrefixes,
  hasSitemapEntry,
  verifyPrefix,
} from "./verify.mjs";

const line = (id, root) => ({ id, label: `v${id}`, ref: `release/${id}`, root });
const index = (...paths) => ({
  files: paths.map((path) => ({ path, sha256: "a".repeat(64), bytes: 1 })),
});

test("expected prefixes follow the plan and the base path", () => {
  assert.deepEqual(expectedPrefixes(line("2.36", false), "/beta-docs"), {
    pagePrefix: "beta-docs/v2.36",
    assetPrefix: "beta-docs/v2.36",
  });
  assert.deepEqual(expectedPrefixes(line("2.37", true), "/beta-docs"), {
    pagePrefix: "beta-docs",
    assetPrefix: "beta-docs",
  });
  assert.deepEqual(expectedPrefixes(line("2.36", false), ""), {
    pagePrefix: "v2.36",
    assetPrefix: "v2.36",
  });
  assert.deepEqual(expectedPrefixes(line("2.37", true), ""), { pagePrefix: "", assetPrefix: "" });
});

test("a tag and main land under their own canonical segments", () => {
  assert.deepEqual(expectedPrefixes(line("2.36.4", false), "/beta-docs"), {
    pagePrefix: "beta-docs/@v2.36.4",
    assetPrefix: "beta-docs/@v2.36.4",
  });
  assert.deepEqual(expectedPrefixes(line("main", false), "/beta-docs"), {
    pagePrefix: "beta-docs/@main",
    assetPrefix: "beta-docs/@main",
  });
});

test("the asset check demands build output under the prefix the plan implies", () => {
  const assets = index("beta-docs/v2.36/index.html", "beta-docs/v2.36/_next/static/chunks/a.js");
  assert.deepEqual(checkAssetPrefix(assets, "beta-docs/v2.36"), {
    ok: true,
    expected: "beta-docs/v2.36/_next/static/",
  });
  // The failure this exists for: a layout that landed at the root while the
  // plan says the version lives under the base path and its own prefix. Every
  // other check in verify.mjs derives its keys from the same base path, so
  // only this one can tell the two apart.
  assert.deepEqual(
    checkAssetPrefix(index("index.html", "_next/static/chunks/a.js"), "beta-docs/v2.36"),
    {
      ok: false,
      expected: "beta-docs/v2.36/_next/static/",
    },
  );
  // The root version's assets sit under the base path with no @id segment, so
  // a non-root layout does not satisfy the root plan either.
  assert.equal(
    checkAssetPrefix(index("beta-docs/v2.37/_next/static/chunks/a.js"), "beta-docs").ok,
    false,
  );
  assert.equal(checkAssetPrefix(index("beta-docs/_next/static/chunks/a.js"), "beta-docs").ok, true);
  // A version with pages but no build output at all is never a real export.
  assert.equal(checkAssetPrefix(index("beta-docs/v2.36/index.html"), "beta-docs/v2.36").ok, false);
  // With no base path the root version's assets are bare.
  assert.equal(checkAssetPrefix(index("_next/static/chunks/a.js"), "").ok, true);
});

const sha = "5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
const prefix = `versions/2.36/${sha}`;
const plan = line("2.36", false);
const hash = (body) => createHash("sha256").update(body).digest("hex");
const EMPTY_REDIRECTS = '{"version":1,"rules":[]}\n';

/**
 * A store holding one laid-out version: the two keys verify reads back, one
 * fingerprinted asset so the asset-prefix check passes, and the index.
 */
function fakeStore(overrides = {}, { redirects = true } = {}) {
  const page = "<!doctype html>";
  const search = "[]";
  const objects = {
    "beta-docs/v2.36/index.html": page,
    "beta-docs/v2.36/api/search": search,
    ...(redirects ? { "_redirects.json": EMPTY_REDIRECTS } : {}),
    ...overrides,
  };
  const files = [
    { path: "beta-docs/v2.36/index.html", sha256: hash(page), bytes: page.length },
    { path: "beta-docs/v2.36/api/search", sha256: hash(search), bytes: search.length },
    { path: "beta-docs/v2.36/_next/static/chunks/a.js", sha256: hash("export {};"), bytes: 10 },
    ...(redirects
      ? [{ path: "_redirects.json", sha256: hash(EMPTY_REDIRECTS), bytes: EMPTY_REDIRECTS.length }]
      : []),
  ];
  const store = new Map(Object.entries(objects).map(([key, body]) => [`${prefix}/${key}`, body]));
  store.set(`${prefix}/_publish.json`, JSON.stringify({ version: 1, files }));
  const reads = [];
  const blobGet = async (key) => {
    reads.push(key);
    const body = store.get(key);
    return body === undefined ? null : { stream: new Response(body).body };
  };
  return { blobGet, reads };
}

test("verifyPrefix passes when every key it reads back matches the index", async () => {
  const { blobGet, reads } = fakeStore();
  const { checks } = await verifyPrefix({
    prefix,
    plan,
    basePath: "/beta-docs",
    token: "t",
    blobGet,
  });
  assert.deepEqual(
    checks.map((check) => check.ok),
    [true, true, true, true],
  );
  assert.deepEqual(reads, [
    `${prefix}/_publish.json`,
    `${prefix}/beta-docs/v2.36/index.html`,
    `${prefix}/beta-docs/v2.36/api/search`,
    `${prefix}/_redirects.json`,
  ]);
});

test("verifyPrefix fails a prefix with no redirects artifact, even an empty one", async () => {
  const { blobGet } = fakeStore({}, { redirects: false });
  const { checks } = await verifyPrefix({
    prefix,
    plan,
    basePath: "/beta-docs",
    token: "t",
    blobGet,
  });
  const failed = checks.filter((check) => !check.ok);
  assert.equal(failed.length, 1);
  assert.match(failed[0].line, /^FAIL _redirects\.json/);
});

test("verifyPrefix fails a redirects artifact that differs from what the index recorded", async () => {
  const { blobGet } = fakeStore({
    "_redirects.json":
      '{"version":1,"rules":[{"source":"a","destination":"b","permanent":true}]}\n',
  });
  const { checks } = await verifyPrefix({
    prefix,
    plan,
    basePath: "/beta-docs",
    token: "t",
    blobGet,
  });
  assert.deepEqual(
    checks.filter((check) => !check.ok).map((check) => check.line.slice(0, 20)),
    ["FAIL _redirects.json"],
  );
});

test("verifyPrefix fails a key whose bytes do not hash to what the index recorded", async () => {
  const { blobGet } = fakeStore({
    "beta-docs/v2.36/index.html": "<!doctype html><!-- swapped -->",
  });
  const { checks } = await verifyPrefix({
    prefix,
    plan,
    basePath: "/beta-docs",
    token: "t",
    blobGet,
  });
  const failed = checks.filter((check) => !check.ok);
  assert.equal(failed.length, 1);
  assert.match(
    failed[0].line,
    /^FAIL beta-docs\/v2\.36\/index\.html \(indexed [0-9a-f]{64}, read [0-9a-f]{64}\)$/,
  );
});

test("verifyPrefix proves the prefix shape before it reads anything from the store", async () => {
  // The read-back is the only path to the store, so a prefix that could
  // address another version's objects must never reach a get.
  for (const bad of [
    `${prefix}/../main/${sha}`,
    `/${prefix}`,
    `versions/2.36/${sha.toUpperCase()}`,
    "versions/evil/x",
  ]) {
    const blobGet = async () => assert.fail(`read the store under ${bad}`);
    await assert.rejects(
      () => verifyPrefix({ prefix: bad, plan, basePath: "/beta-docs", token: "t", blobGet }),
      /versions\/<id>\/<sha>/,
      `accepted ${bad}`,
    );
  }
});

const missingBlobGet = async () => null;

test("a prefix with no _publish.json fails as an incomplete upload", async () => {
  const { checks } = await verifyPrefix({
    prefix,
    plan,
    basePath: "/beta-docs",
    token: "t",
    blobGet: missingBlobGet,
  });
  assert.equal(checks.length, 1);
  assert.equal(checks[0].ok, false);
  assert.match(checks[0].error, /_publish\.json is missing/);
});

test("a root plan must index the sitemap at the base path; other versions need none", () => {
  const root = line("2.37", true);
  assert.deepEqual(checkSitemap(index("beta-docs/sitemap.xml"), root, "/beta-docs"), {
    ok: true,
    expected: "beta-docs/sitemap.xml",
  });
  assert.equal(checkSitemap(index("beta-docs/index.html"), root, "/beta-docs").ok, false);
  assert.equal(checkSitemap(index("beta-docs/v2.36/sitemap.xml"), root, "/beta-docs").ok, false);
  assert.equal(checkSitemap(index("sitemap.xml"), root, "").ok, true);
  assert.equal(
    checkSitemap(index("beta-docs/index.html"), line("2.36", false), "/beta-docs"),
    null,
  );
});

const sitemapXml = (...locs) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((loc) => `<url><loc>${loc}</loc></url>`)
    .join("")}</urlset>`;

test("verifyPrefix fails a root publish whose index lacks the sitemap", async () => {
  const rootPlan = line("2.37", true);
  const rootPrefix = `versions/2.37/${sha}`;
  const populated = sitemapXml("https://coder.com/beta-docs/");
  const build = (withSitemap, sitemap = populated) => {
    const page = "<!doctype html>";
    const search = "[]";
    const files = [
      { path: "beta-docs/index.html", sha256: hash(page), bytes: page.length },
      { path: "beta-docs/api/search", sha256: hash(search), bytes: search.length },
      { path: "beta-docs/_next/static/chunks/a.js", sha256: hash("export {};"), bytes: 10 },
      { path: "_redirects.json", sha256: hash(EMPTY_REDIRECTS), bytes: EMPTY_REDIRECTS.length },
      ...(withSitemap
        ? [{ path: "beta-docs/sitemap.xml", sha256: hash(sitemap), bytes: sitemap.length }]
        : []),
    ];
    const store = new Map([
      [`${rootPrefix}/beta-docs/index.html`, page],
      [`${rootPrefix}/beta-docs/api/search`, search],
      [`${rootPrefix}/_redirects.json`, EMPTY_REDIRECTS],
      ...(withSitemap ? [[`${rootPrefix}/beta-docs/sitemap.xml`, sitemap]] : []),
      [`${rootPrefix}/_publish.json`, JSON.stringify({ version: 1, files })],
    ]);
    return async (key) => {
      const body = store.get(key);
      return body === undefined ? null : { stream: new Response(body).body };
    };
  };
  const run = (withSitemap, sitemap) =>
    verifyPrefix({
      prefix: rootPrefix,
      plan: rootPlan,
      basePath: "/beta-docs",
      token: "t",
      blobGet: build(withSitemap, sitemap),
    });
  assert.equal(
    (await run(true)).checks.every((check) => check.ok),
    true,
  );
  const failed = (await run(false)).checks.filter((check) => !check.ok);
  assert.equal(failed.length, 1);
  assert.match(failed[0].error, /beta-docs\/sitemap\.xml/);
});

test("verifyPrefix fails a root publish whose sitemap is empty, before any manifest write", async () => {
  const rootPrefix = `versions/2.37/${sha}`;
  const empty = sitemapXml();
  const page = "<!doctype html>";
  const files = [
    { path: "beta-docs/index.html", sha256: hash(page), bytes: page.length },
    { path: "beta-docs/api/search", sha256: hash("[]"), bytes: 2 },
    { path: "beta-docs/_next/static/chunks/a.js", sha256: hash("export {};"), bytes: 10 },
    { path: "beta-docs/sitemap.xml", sha256: hash(empty), bytes: empty.length },
    { path: "_redirects.json", sha256: hash(EMPTY_REDIRECTS), bytes: EMPTY_REDIRECTS.length },
  ];
  const store = new Map([
    [`${rootPrefix}/beta-docs/index.html`, page],
    [`${rootPrefix}/beta-docs/api/search`, "[]"],
    [`${rootPrefix}/beta-docs/sitemap.xml`, empty],
    [`${rootPrefix}/_redirects.json`, EMPTY_REDIRECTS],
    [`${rootPrefix}/_publish.json`, JSON.stringify({ version: 1, files })],
  ]);
  const { checks } = await verifyPrefix({
    prefix: rootPrefix,
    plan: line("2.37", true),
    basePath: "/beta-docs",
    token: "t",
    blobGet: async (key) => {
      const body = store.get(key);
      return body === undefined ? null : { stream: new Response(body).body };
    },
  });
  const failed = checks.filter((check) => !check.ok);
  assert.equal(failed.length, 1);
  assert.match(failed[0].error, /sitemap.*no <loc>/);
});

test("hasSitemapEntry needs a <loc> inside a sitemap urlset, parsed rather than matched", () => {
  assert.equal(hasSitemapEntry(sitemapXml("https://coder.com/docs/")), true);
  assert.equal(hasSitemapEntry(sitemapXml()), false);
  assert.equal(hasSitemapEntry("<html><body>Not found</body></html>"), false);
  assert.equal(hasSitemapEntry("<urlset><url><loc>"), false);
  assert.equal(
    hasSitemapEntry(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><!-- <loc>x</loc> --></urlset>`,
    ),
    false,
  );
});

test("hasSitemapEntry, given a prefix, needs every <loc> to sit under it", () => {
  const under = "https://coder.com/docs/";
  assert.equal(hasSitemapEntry(sitemapXml(`${under}`, `${under}admin/`), under), true);
  assert.equal(
    hasSitemapEntry(sitemapXml("https://coder.com/docs", `${under}admin`), under),
    true,
    "the home page's no-slash form is the site URL itself",
  );
  assert.equal(hasSitemapEntry(sitemapXml("https://coder.com/docs-x"), under), false);
  assert.equal(
    hasSitemapEntry(sitemapXml(`${under}admin/`, "https://coder.com/beta-docs/"), under),
    false,
  );
});

test("verifyPrefix refuses an index whose path could carry a workflow command", async () => {
  const { blobGet } = fakeStore();
  const hostile = "beta-docs/v2.36/\n::error title=pwned::injected\n::stop-commands::x/index.html";
  const poisoned = async (key) =>
    key === `${prefix}/_publish.json`
      ? {
          stream: new Response(
            JSON.stringify({
              version: 1,
              files: [{ path: hostile, sha256: "a".repeat(64), bytes: 1 }],
            }),
          ).body,
        }
      : blobGet(key);
  await assert.rejects(
    () => verifyPrefix({ prefix, plan, basePath: "/beta-docs", token: "t", blobGet: poisoned }),
    (error) => /unsafe path/.test(error.message) && !/[\r\n]/.test(error.message),
  );
});
