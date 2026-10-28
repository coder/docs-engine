import assert from "node:assert/strict";
import { test } from "node:test";
import { failureLine, probe, samplePage, smokeTargets } from "./smoke.mjs";
import { hasSitemapEntry } from "./verify.mjs";

const index = {
  files: [
    { path: "beta-docs/v0.1/index.html" },
    { path: "beta-docs/v0.1/_next/static/chunks/a.js" },
    { path: "beta-docs/v0.1/admin/index.html" },
    { path: "beta-docs/v0.1/admin/users/index.html" },
    { path: "beta-docs/v0.1/admin/users.md" },
    { path: "beta-docs/v0.1/llms.txt" },
  ],
};
const line = { kind: "line", id: "0.1", ref: "release/0.1", root: false };

test("samplePage picks the shortest bare page under the prefix, never the root or an asset", () => {
  assert.equal(samplePage(index, "beta-docs/v0.1"), "admin");
  assert.equal(samplePage({ files: [{ path: "beta-docs/index.html" }] }, "beta-docs"), undefined);
  assert.equal(
    samplePage({ files: [{ path: "index.html" }, { path: "guide/index.html" }] }, ""),
    "guide",
  );
});

test("smokeTargets asks for the version root, its bare form, and one bare page (and, for the mainline, the sitemap) through the public site", () => {
  const targets = smokeTargets({
    plan: line,
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    index,
  });
  assert.deepEqual(
    targets.map((t) => t.url),
    [
      "https://coder.com/beta-docs/v0.1/",
      "https://coder.com/beta-docs/v0.1",
      "https://coder.com/beta-docs/v0.1/admin",
    ],
  );
  // The mainline is laid out at the root: no bare version root, and pages sit directly under the base path.
  const root = smokeTargets({
    plan: { kind: "line", id: "0.2", ref: "release/0.2", root: true },
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    index: { files: [{ path: "beta-docs/index.html" }, { path: "beta-docs/admin/index.html" }] },
  });
  assert.deepEqual(
    root.map((t) => t.url),
    [
      "https://coder.com/beta-docs/",
      "https://coder.com/beta-docs/sitemap.xml",
      "https://coder.com/beta-docs/admin",
    ],
  );
  assert.throws(
    () =>
      smokeTargets({
        plan: line,
        basePath: "/beta-docs",
        siteUrl: "https://coder.com/docs",
        index,
      }),
    /does not match DOCS_BASE_PATH/,
  );
  // The variable may carry a trailing slash; the URLs must not carry a double one.
  const slashed = smokeTargets({
    plan: line,
    basePath: "/beta-docs/",
    siteUrl: "https://coder.com/beta-docs/",
    index,
  });
  assert.deepEqual(
    slashed.map((t) => t.url),
    targets.map((t) => t.url),
  );
});

test("smokeTargets requests pages from the serve URL and still checks the sitemap against the site URL", () => {
  const plan = { kind: "line", id: "0.2", ref: "release/0.2", root: true };
  const targets = smokeTargets({
    plan,
    basePath: "/docs",
    siteUrl: "https://coder.com/docs",
    serveUrl: "https://docs-router.coderite.app/docs",
    index: { files: [{ path: "docs/index.html" }, { path: "docs/admin/index.html" }] },
  });
  assert.deepEqual(
    targets.map((t) => t.url),
    [
      "https://docs-router.coderite.app/docs/",
      "https://docs-router.coderite.app/docs/sitemap.xml",
      "https://docs-router.coderite.app/docs/admin",
    ],
  );
  const sitemap = targets.find((t) => t.label === "sitemap");
  const listing = (loc) =>
    `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${loc}</loc></url></urlset>`;
  assert.equal(sitemap.validate(listing("https://coder.com/docs/admin/")), true);
  assert.equal(sitemap.validate(listing("https://docs-router.coderite.app/docs/admin/")), false);
});

test("smokeTargets refuses a serve URL whose path is not the base path", () => {
  const args = {
    plan: line,
    basePath: "/docs",
    siteUrl: "https://coder.com/docs",
    index,
  };
  // A smoke URL meant for the other site, or one missing its base path, fails the publish.
  assert.throws(
    () => smokeTargets({ ...args, serveUrl: "https://coder-docs-router.coderite.app/beta-docs" }),
    /DOCS_SMOKE_URL.*does not match DOCS_BASE_PATH \/docs/,
  );
  assert.throws(
    () => smokeTargets({ ...args, serveUrl: "https://docs-router.coderite.app" }),
    /DOCS_SMOKE_URL/,
  );
  assert.throws(
    () => smokeTargets({ ...args, serveUrl: "http://docs-router.coderite.app/docs" }),
    /DOCS_SMOKE_URL/,
  );
  // An empty serve URL means the site URL.
  assert.deepEqual(
    smokeTargets({ ...args, serveUrl: "" }).map((t) => t.url),
    smokeTargets(args).map((t) => t.url),
  );
});

function fakeFetch(script) {
  let call = 0;
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    const status = script[Math.min(call++, script.length - 1)];
    return {
      status,
      headers: new Headers(status === 200 ? { "content-type": "text/html; charset=utf-8" } : {}),
    };
  };
  return { fetch, seen };
}

test("probe passes only after two consecutive all-200 rounds past the settle time, with a fresh query each time", async () => {
  const targets = [
    { label: "a", url: "https://x/a" },
    { label: "b", url: "https://x/b" },
  ];
  // Round 1: a 500 (old version), round 2 onward: 200.
  const { fetch, seen } = fakeFetch([500, 200, 200, 200, 200, 200]);
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    const sleep = async (ms) => {
      clock += ms;
    };
    const result = await probe(targets, {
      fetch,
      sleep,
      attempts: 10,
      intervalMs: 10_000,
      settleMs: 70_000,
    });
    assert.equal(result.ok, true);
    // Rounds 2-8 are all green but the settle time only passes at t=70s (round 8).
    assert.equal(result.rounds.length, 8);
    assert.ok(
      new Set(seen).size === seen.length,
      "every request carries a distinct cache-busting query",
    );
    assert.match(seen[0], /\?smoke=0-1$/);
  } finally {
    Date.now = realNow;
  }
});

test("probe fails when a target never comes back", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const { fetch } = fakeFetch([503]);
  const result = await probe(targets, {
    fetch,
    sleep: async () => {},
    attempts: 3,
    intervalMs: 0,
    settleMs: 0,
  });
  assert.equal(result.ok, false);
  assert.equal(result.rounds.length, 3);
  assert.equal(result.rounds.at(-1)[0].status, 503);
});

const hangingFetch = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });

test("probe times out a hanging request and counts it as a failed round", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const result = await probe(targets, {
    fetch: hangingFetch,
    sleep: async () => {},
    attempts: 1,
    timeoutMs: 20,
  });
  assert.equal(result.ok, false);
  assert.match(result.rounds[0][0].type, /TimeoutError|timeout/i);
});

const resetFetch = async () => {
  throw new Error("ECONNRESET");
};

test("probe treats a thrown fetch as a failed round, not a crash", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const result = await probe(targets, { fetch: resetFetch, sleep: async () => {}, attempts: 1 });
  assert.equal(result.ok, false);
  assert.match(result.rounds[0][0].type, /ECONNRESET/);
});

const sitemapXml = (...locs) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((loc) => `<url><loc>${loc}</loc></url>`)
    .join("")}</urlset>`;

test("a root publish also smokes the sitemap, which a non-root one has none of", () => {
  const rootPlan = { kind: "line", id: "0.2", ref: "release/0.2", root: true };
  const rootIndex = {
    files: [{ path: "beta-docs/index.html" }, { path: "beta-docs/sitemap.xml" }],
  };
  const targets = smokeTargets({
    plan: rootPlan,
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    index: rootIndex,
  });
  const sitemap = targets.find((t) => t.url === "https://coder.com/beta-docs/sitemap.xml");
  assert.ok(sitemap, "no sitemap target");
  assert.equal(sitemap.contentType, "application/xml");
  assert.equal(sitemap.validate(sitemapXml("https://coder.com/beta-docs/")), true);
  assert.equal(sitemap.validate(sitemapXml()), false);
  // A DOCS_SITE_URL missed in the workflow would list /beta-docs/ URLs under /docs.
  assert.equal(sitemap.validate(sitemapXml("https://coder.com/docs/")), false);
  assert.equal(sitemap.validate(sitemapXml("https://coder.com/beta-docs-x/")), false);
  assert.equal(
    smokeTargets({
      plan: line,
      basePath: "/beta-docs",
      siteUrl: "https://coder.com/beta-docs",
      index,
    }).some((t) => t.url.endsWith("sitemap.xml")),
    false,
  );
});

test("probe holds a target to its own content type and body check", async () => {
  const body = (text, type) => async () => ({
    status: 200,
    headers: new Headers({ "content-type": type }),
    text: async () => text,
  });
  const target = () => ({
    label: "sitemap",
    url: "https://x/sitemap.xml",
    contentType: "application/xml",
    validate: hasSitemapEntry,
  });
  const run = (text, type) =>
    probe([target()], {
      fetch: body(text, type),
      sleep: async () => {},
      attempts: 1,
      settleMs: 0,
    });
  assert.equal(
    (await run(sitemapXml("https://x/"), "application/xml; charset=utf-8")).rounds[0][0].ok,
    true,
  );
  assert.equal((await run(sitemapXml(), "application/xml")).rounds[0][0].ok, false);
  assert.equal((await run(sitemapXml("https://x/"), "text/html")).rounds[0][0].ok, false);
});

test("a failed body check is named in the result and in the final failure line", async () => {
  const fetchEmpty = async () => ({
    status: 200,
    headers: new Headers({ "content-type": "application/xml" }),
    text: async () => sitemapXml(),
  });
  const result = await probe(
    [
      {
        label: "sitemap",
        url: "https://x/sitemap.xml",
        contentType: "application/xml",
        validate: hasSitemapEntry,
      },
    ],
    { fetch: fetchEmpty, sleep: async () => {}, attempts: 1 },
  );
  const [r] = result.rounds[0];
  assert.equal(r.valid, false);
  assert.match(
    failureLine(r),
    /^FAIL sitemap: https:\/\/x\/sitemap\.xml -> 200 \(body check failed\)$/,
  );
  assert.equal(
    failureLine({ label: "page", url: "https://x/a", status: 404, type: "", valid: true }),
    "FAIL page: https://x/a -> 404",
  );
});
