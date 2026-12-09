import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DOCS_CONTENT_SECURITY_POLICY, docsContentSecurityPolicy } from "@coder/docs-config";
import {
  type ManifestReader,
  couldBeArchiveObject,
  createManifestReader,
  lineKey,
  parseManifestItems,
  tagKey,
} from "@coder/docs-manifest";
import { createArchiveHandler } from "./archive-handler.js";
import type { ArchiveDeps, Getter } from "./archive.js";
import type { ObjectIndex } from "./object-index.js";
import { notFoundResponse } from "./pages.js";
import {
  type StoreFailureEvent,
  type StoreFailureKind,
  type StoreFailureReporter,
  createStoreFailureReporter,
} from "./store-failure-report.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const PREFIX = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
const ARCHIVE_DEPLOYMENT = `https://abc123.private.blob.vercel-storage.com/${PREFIX}`;
const MAINLINE_PREFIX = `versions/2.37/${"a".repeat(40)}`;
const MAINLINE_DEPLOYMENT = `https://abc123.private.blob.vercel-storage.com/${MAINLINE_PREFIX}`;
const SHORT_LIVED = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";

const items: Record<string, unknown> = {
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "a".repeat(40),
    deployment: MAINLINE_DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  [lineKey("2.36")]: {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: "5627dae63cb058e4c0b4f3eb2019437ad3c268ce",
    deployment: ARCHIVE_DEPLOYMENT,
    publishedAt: "2026-09-04T10:16:00Z",
  },
  [lineKey("2.38")]: {
    id: "2.38",
    label: "v2.38",
    ref: "release/2.38",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:17:00Z",
  },
  mainline: "2.37",
};
const manifest = parseManifestItems(items);
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };

type Stored = { body: string; contentType: string; etag: string };

const noObjectIndex: ObjectIndex = async () => null;

function fakeGet(store: Record<string, Stored>) {
  const calls: string[] = [];
  const get = async (pathname: string, options: { ifNoneMatch?: string }) => {
    calls.push(pathname);
    const hit = store[pathname];
    if (!hit) return null;
    const blob = { contentType: hit.contentType, etag: hit.etag, size: hit.body.length };
    if (options.ifNoneMatch === hit.etag) return { statusCode: 304, stream: null, blob };
    return { statusCode: 200, stream: new Blob([hit.body]).stream(), blob };
  };
  return { get: get as never, calls };
}

const page: Stored = {
  body: "<html>archived</html>",
  contentType: "text/html; charset=utf-8",
  etag: '"e1"',
};
const store = {
  [`${PREFIX}/@2.36/admin/index.html`]: page,
  [`${PREFIX}/@2.36/images/logo.svg`]: {
    body: "<svg/>",
    contentType: "image/svg+xml",
    etag: '"s1"',
  },
  [`${PREFIX}/@2.36/images/upper.SVG`]: {
    body: "<svg/>",
    contentType: "image/svg+xml",
    etag: '"s2"',
  },
  [`${PREFIX}/@2.36/_next/static/chunks/a.js`]: {
    body: "export {};",
    contentType: "text/javascript; charset=utf-8",
    etag: '"j1"',
  },
  [`${MAINLINE_PREFIX}/index.html`]: {
    body: "<html>home</html>",
    contentType: "text/html; charset=utf-8",
    etag: '"h1"',
  },
  [`${PREFIX}/_not-found/index.html`]: {
    body: "<html>2.36 not found</html>",
    contentType: "text/html; charset=utf-8",
    etag: '"n1"',
  },
  [`${MAINLINE_PREFIX}/_not-found/index.html`]: {
    body: "<html>mainline not found</html>",
    contentType: "text/html; charset=utf-8",
    etag: '"n2"',
  },
};
// The stores of the archives before the docs site shipped its own not-found
// page: the same objects without either `_not-found/index.html`.
const storeWithoutNotFound = Object.fromEntries(
  Object.entries(store).filter(([key]) => !key.endsWith("/_not-found/index.html")),
);

function handlerWith(
  getter: { get: Getter; calls: string[] } = fakeGet(store),
  overrides: {
    reader?: ManifestReader;
    basePath?: string;
    headersTimeoutMs?: number;
    attemptTimeoutMs?: number;
    now?: () => number;
    sleep?: ArchiveDeps["sleep"];
    reportStoreFailure?: StoreFailureReporter;
    objectIndex?: ObjectIndex;
  } = {},
) {
  const handler = createArchiveHandler({
    getReader: () => overrides.reader ?? reader,
    get: () => getter.get,
    basePath: overrides.basePath,
    headersTimeoutMs: overrides.headersTimeoutMs,
    attemptTimeoutMs: overrides.attemptTimeoutMs,
    now: overrides.now,
    reportStoreFailure: overrides.reportStoreFailure,
    sleep: "sleep" in overrides ? overrides.sleep : async () => {},
    // These fixtures predate the index, so the store answers every read as it did then.
    objectIndex: "objectIndex" in overrides ? overrides.objectIndex : noObjectIndex,
  });
  return { handler, calls: getter.calls };
}

test("GET serves an archived page with the archive's headers and cache rule", async () => {
  const { handler } = handlerWith();
  const response = await handler(new Request("https://docs.example/@2.36/admin/"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("etag"), '"e1"');
  assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
  assert.equal(response.headers.get("cdn-cache-control"), SHORT_LIVED);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(
    response.headers.get("content-security-policy") ?? "",
    /script-src 'self' 'unsafe-inline'/,
  );
  // Nothing that would stop a CDN from keeping the response.
  assert.equal(response.headers.has("set-cookie"), false);
  assert.equal(response.headers.has("vary"), false);
  assert.equal(await response.text(), "<html>archived</html>");
});

function setAnalyticsEnv(value: string | undefined): void {
  // Assigning undefined to process.env stores the string "undefined"; only delete unsets it.
  if (value === undefined) delete process.env.DOCS_ANALYTICS;
  else process.env.DOCS_ANALYTICS = value;
}

async function withAnalyticsEnv(value: string | undefined, run: () => Promise<void>) {
  const saved = process.env.DOCS_ANALYTICS;
  setAnalyticsEnv(value);
  try {
    await run();
  } finally {
    setAnalyticsEnv(saved);
  }
}

test("archive responses keep the reviewed policy while DOCS_ANALYTICS is off", async () => {
  const { handler } = handlerWith();
  for (const value of [undefined, "", "0"]) {
    await withAnalyticsEnv(value, async () => {
      const response = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(response.headers.get("content-security-policy"), DOCS_CONTENT_SECURITY_POLICY);
    });
  }
});

test("archive pages allow the consent manager and tag manager while DOCS_ANALYTICS is on", async () => {
  const { handler } = handlerWith();
  await withAnalyticsEnv("1", async () => {
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(
      response.headers.get("content-security-policy"),
      docsContentSecurityPolicy({ analytics: true }),
    );
    const scriptSrc = (response.headers.get("content-security-policy")?.split(";")[0] ?? "").split(
      /\s+/,
    );
    const jsdelivr = scriptSrc
      .filter((source) => source.startsWith("https:"))
      .map((source) => new URL(source))
      .filter((url) => url.host === "cdn.jsdelivr.net")
      .map((url) => url.pathname);
    assert.deepEqual(jsdelivr, ["/npm/hockeystack@latest/"]);
    const svg = await handler(new Request("https://docs.example/@2.36/images/logo.svg"));
    assert.equal(svg.headers.get("content-security-policy"), "sandbox; frame-ancestors 'self'");
  });
});

test("a bare page path is served, never redirected to the slash form", async () => {
  const { handler } = handlerWith();
  const response = await handler(
    new Request("https://docs.example/@2.36/admin", { redirect: "manual" }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.has("location"), false);
  assert.equal(await response.text(), "<html>archived</html>");
});

test("the mainline is served from its own prefix at the root", async () => {
  const { handler } = handlerWith();
  const response = await handler(new Request("https://docs.example/"));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html>home</html>");
});

test("HEAD carries the GET headers and no body; other methods get 405 before the store is asked", async () => {
  const { handler, calls } = handlerWith();
  const headed = await handler(
    new Request("https://docs.example/@2.36/admin/", { method: "HEAD" }),
  );
  assert.equal(headed.status, 200);
  assert.equal(headed.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(headed.headers.get("cache-control"), SHORT_LIVED);
  assert.equal(await headed.text(), "");
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const response = await handler(new Request("https://docs.example/@2.36/admin/", { method }));
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  }
  assert.equal(calls.length, 1);
});

test("a fingerprinted asset is immutable and an SVG gets the sandboxing policy", async () => {
  const { handler } = handlerWith();
  const asset = await handler(new Request("https://docs.example/@2.36/_next/static/chunks/a.js"));
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const svg = await handler(new Request("https://docs.example/@2.36/images/logo.svg"));
  assert.equal(svg.status, 200);
  assert.equal(svg.headers.get("content-type"), "image/svg+xml");
  assert.equal(svg.headers.get("content-security-policy"), "sandbox; frame-ancestors 'self'");
  const upper = await handler(new Request("https://docs.example/@2.36/images/upper.SVG"));
  assert.equal(upper.status, 200);
  assert.equal(upper.headers.get("content-security-policy"), "sandbox; frame-ancestors 'self'");
});

test("If-None-Match matching the blob's ETag yields a 304 with no Content-Type", async () => {
  const { handler } = handlerWith();
  const response = await handler(
    new Request("https://docs.example/@2.36/admin/", { headers: { "if-none-match": '"e1"' } }),
  );
  assert.equal(response.status, 304);
  assert.equal(response.headers.has("content-type"), false);
  assert.equal(response.headers.get("etag"), '"e1"');
  assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
});

test("a miss inside a known version is answered with that version's own not-found page", async () => {
  const { handler, calls } = handlerWith();
  // A percent-encoded slash survives the URL parser (a literal `..` segment
  // would not), so it is the unsafe shape that can actually reach the handler.
  for (const path of ["/@2.36/nope/", "/@2.36/a%2fb/"]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    // The same headers a page gets: the security set and the short-lived
    // cache rule, so a probe for a missing page is answered from the edge.
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
    assert.equal(response.headers.get("cdn-cache-control"), SHORT_LIVED);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      response.headers.get("content-security-policy") ?? "",
      /script-src 'self' 'unsafe-inline'/,
    );
    // No validator on a 404 body: a client's If-None-Match for the missing
    // URL must never turn into a 304.
    assert.equal(response.headers.has("etag"), false, path);
    assert.equal(await response.text(), "<html>2.36 not found</html>", path);
  }
  // The unsafe segment never asked the store for the page itself or for the
  // version's redirects; both misses read the version's not-found object, and
  // neither needed the mainline's.
  assert.deepEqual(calls, [
    `${PREFIX}/@2.36/nope/index.html`,
    `${PREFIX}/_redirects.json`,
    `${PREFIX}/_not-found/index.html`,
    `${PREFIX}/_not-found/index.html`,
  ]);
});

test("an unknown version and a miss on the mainline are answered with the mainline's not-found page", async () => {
  const { handler, calls } = handlerWith();
  for (const path of ["/@9.9/admin/", "/nope/", "/@2.37/nope/"]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
    assert.equal(await response.text(), "<html>mainline not found</html>", path);
  }
  assert.deepEqual(calls, [
    `${MAINLINE_PREFIX}/_not-found/index.html`,
    `${MAINLINE_PREFIX}/nope/index.html`,
    `${MAINLINE_PREFIX}/_redirects.json`,
    `${MAINLINE_PREFIX}/_not-found/index.html`,
    `${MAINLINE_PREFIX}/nope/index.html`,
    `${MAINLINE_PREFIX}/_not-found/index.html`,
  ]);
});

test("HEAD on a miss carries the not-found page's headers and no body", async () => {
  const { handler } = handlerWith();
  const response = await handler(
    new Request("https://docs.example/@2.36/nope/", { method: "HEAD" }),
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
  assert.equal(await response.text(), "");
});

test("a version whose archive has no not-found page falls back to the mainline's", async () => {
  const partial = fakeGet({
    ...storeWithoutNotFound,
    [`${MAINLINE_PREFIX}/_not-found/index.html`]: store[`${MAINLINE_PREFIX}/_not-found/index.html`],
  });
  const { handler, calls } = handlerWith(partial);
  const response = await handler(new Request("https://docs.example/@2.36/nope/"));
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "<html>mainline not found</html>");
  assert.deepEqual(calls, [
    `${PREFIX}/@2.36/nope/index.html`,
    `${PREFIX}/_redirects.json`,
    `${PREFIX}/_not-found/index.html`,
    `${MAINLINE_PREFIX}/_not-found/index.html`,
  ]);
});

test("the plain 404 remains when no archive carries a not-found page", async () => {
  const { handler, calls } = handlerWith(fakeGet(storeWithoutNotFound));
  for (const path of ["/@9.9/admin/", "/@2.36/nope/", "/@2.36/a%2fb/"]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
    assert.equal(response.headers.get("cdn-cache-control"), SHORT_LIVED);
    assert.match(await response.text(), /Version not found/);
  }
  // The unknown version and the unsafe segment never asked the store for a
  // page; every miss asked both archives for their not-found page.
  assert.deepEqual(calls, [
    `${MAINLINE_PREFIX}/_not-found/index.html`,
    `${PREFIX}/@2.36/nope/index.html`,
    `${PREFIX}/_redirects.json`,
    `${PREFIX}/_not-found/index.html`,
    `${MAINLINE_PREFIX}/_not-found/index.html`,
    `${PREFIX}/_not-found/index.html`,
    `${MAINLINE_PREFIX}/_not-found/index.html`,
  ]);
});

test("a store failure while reading the not-found page degrades to the plain 404, never a 500", async () => {
  let reads = 0;
  const flaky = {
    get: (async (pathname: string) => {
      reads++;
      if (pathname.endsWith("/_not-found/index.html")) throw new Error("store down");
      return null;
    }) as never,
    calls: [],
  };
  const { handler } = handlerWith(flaky);
  const response = await handler(new Request("https://docs.example/@2.36/nope/"));
  assert.equal(response.status, 404);
  assert.match(await response.text(), /Version not found/);
  assert.equal(reads, 4);
});

test("an item that still names a Vercel deployment is unpublished, never fetched", async () => {
  const { handler, calls } = handlerWith();
  const response = await handler(new Request("https://docs.example/@2.38/admin/"));
  assert.equal(response.status, 404);
  // Its deployment is no archive, so only the mainline's not-found page is read.
  assert.deepEqual(calls, [`${MAINLINE_PREFIX}/_not-found/index.html`]);
  assert.equal(await response.text(), "<html>mainline not found</html>");
});

test("the root keeps its placeholder when no mainline is published; other paths are 404", async () => {
  const noMainline = parseManifestItems({
    [lineKey("2.36")]: {
      id: "2.36",
      label: "v2.36",
      ref: "release/2.36",
      sha: "5627dae63cb058e4c0b4f3eb2019437ad3c268ce",
      deployment: ARCHIVE_DEPLOYMENT,
      publishedAt: "2026-09-04T10:16:00Z",
    },
  });
  const { handler } = handlerWith(fakeGet(store), {
    reader: { read: async () => ({ manifest: noMainline, fetchedAt: Date.now() }) },
  });
  const root = await handler(new Request("https://docs.example/"));
  assert.equal(root.status, 200);
  assert.match(await root.text(), /No mainline version is published yet/);
  const other = await handler(new Request("https://docs.example/admin/"));
  assert.equal(other.status, 404);
  // Without a mainline there is no not-found page to serve, so the plain
  // HTML stands.
  assert.match(await other.text(), /Version not found/);
});

test("the router's own routes are recognised without consulting the manifest or the store", async () => {
  let reads = 0;
  const counting: ManifestReader = {
    read: async () => {
      reads++;
      return { manifest, fetchedAt: Date.now() };
    },
  };
  const { handler, calls } = handlerWith(fakeGet(store), { reader: counting });
  const favicon = await handler(new Request("https://docs.example/favicon.ico"));
  assert.equal(favicon.status, 404);
  assert.equal(reads, 0);
  const versions = await handler(new Request("https://docs.example/versions.json/"));
  assert.equal(versions.status, 200);
  assert.equal(versions.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal((await versions.json()).schemaVersion, 1);
  assert.equal(calls.length, 0);
});

test("under a base path, the site lives beneath it and the literal root is the placeholder", async () => {
  const { handler } = handlerWith(fakeGet(store), { basePath: "/beta-docs" });
  const prefixed = await handler(new Request("https://docs.example/beta-docs/@2.36/admin/"));
  // The archive key keeps the base path, exactly as the publish laid it out.
  assert.equal(prefixed.status, 404);
  const withBase = fakeGet({
    [`${PREFIX}/beta-docs/@2.36/admin/index.html`]: page,
    // The layout writes every version's not-found page under the base path
    // and never under its `@<id>` segment.
    [`${PREFIX}/beta-docs/_not-found/index.html`]: store[`${PREFIX}/_not-found/index.html`],
    [`${MAINLINE_PREFIX}/beta-docs/_not-found/index.html`]:
      store[`${MAINLINE_PREFIX}/_not-found/index.html`],
  });
  const { handler: based, calls } = handlerWith(withBase, { basePath: "/beta-docs" });
  const served = await based(new Request("https://docs.example/beta-docs/@2.36/admin"));
  assert.equal(served.status, 200);
  const missing = await based(new Request("https://docs.example/beta-docs/@2.36/nope"));
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "<html>2.36 not found</html>");
  const unknown = await based(new Request("https://docs.example/beta-docs/@9.9/"));
  assert.equal(unknown.status, 404);
  assert.equal(await unknown.text(), "<html>mainline not found</html>");
  // A path outside the base path is a miss too, answered with the mainline's page.
  const outside = await based(new Request("https://docs.example/elsewhere/"));
  assert.equal(outside.status, 404);
  assert.equal(await outside.text(), "<html>mainline not found</html>");
  assert.deepEqual(calls, [
    `${PREFIX}/beta-docs/@2.36/admin/index.html`,
    `${PREFIX}/beta-docs/@2.36/nope/index.html`,
    `${PREFIX}/_redirects.json`,
    `${PREFIX}/beta-docs/_not-found/index.html`,
    `${MAINLINE_PREFIX}/beta-docs/_not-found/index.html`,
    `${MAINLINE_PREFIX}/beta-docs/_not-found/index.html`,
  ]);
  const root = await based(new Request("https://docs.example/"));
  assert.equal(root.status, 200);
  assert.match(await root.text(), /No mainline version is published yet/);
  const versions = await based(new Request("https://docs.example/beta-docs/versions.json"));
  assert.equal(versions.status, 200);
  const slashed = await based(new Request("https://docs.example/beta-docs/versions.json/"));
  assert.equal(slashed.status, 200);
  assert.equal((await slashed.json()).schemaVersion, 1);
  const favicon = await based(new Request("https://docs.example/beta-docs/FAVICON.ico"));
  assert.equal(favicon.status, 404);
  assert.equal(calls.length, 6);
});

test("under a base path, /releases.json goes to the releases handler, not the archive", async () => {
  let served = 0;
  const getter = fakeGet(store);
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => getter.get,
    basePath: "/beta-docs",
    releases: async () => {
      served++;
      return Response.json({ schemaVersion: 1 });
    },
    objectIndex: noObjectIndex,
  });
  const plain = await handler(new Request("https://docs.example/beta-docs/releases.json"));
  assert.equal(plain.status, 200);
  const slashed = await handler(new Request("https://docs.example/beta-docs/releases.json/"));
  assert.equal(slashed.status, 200);
  assert.equal(served, 2);
  assert.equal(getter.calls.length, 0);
  const { handler: without } = handlerWith(fakeGet(store), { basePath: "/beta-docs" });
  const missing = await without(new Request("https://docs.example/beta-docs/releases.json"));
  assert.equal(missing.status, 404);
});

test("a store failure degrades to a 503 that is never cached", async () => {
  const failing = {
    get: (async () => {
      throw new Error("store down");
    }) as never,
    calls: [],
  };
  const { handler } = handlerWith(failing);
  const response = await handler(new Request("https://docs.example/@2.36/admin/"));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(await response.text(), "Documentation is temporarily unavailable.");
});

/** A store that refuses `refused` keys with `status` and holds nothing else. */
function refusingGet(status: string, refused: (key: string) => boolean) {
  const calls: string[] = [];
  const get: Getter = async (pathname) => {
    calls.push(pathname);
    if (refused(pathname)) throw new Error(`Vercel Blob: Failed to fetch blob: ${status}`);
    return null;
  };
  return { get, calls };
}

test("a store 400 or 414 on an ordinary key is a 503 that is never cached, logged once a minute with the key's shape", async () => {
  for (const status of ["400 Bad Request", "414 URI Too Long"]) {
    const error = mock.method(console, "error", () => {});
    try {
      let now = 0;
      const { handler } = handlerWith(
        refusingGet(status, () => true),
        { now: () => now },
      );
      const request = () => new Request("https://docs.example/@2.36/admin/");
      const first = await handler(request());
      assert.equal(first.status, 503, status);
      assert.equal(first.headers.get("cache-control"), "no-store", status);
      await handler(request());
      assert.equal(error.mock.callCount(), 1, status);
      const logged = error.mock.calls[0]?.arguments.map(String).join(" ") ?? "";
      assert.match(logged, /length \d+/, status);
      assert.doesNotMatch(logged, /admin/, status);
      now += 60_000;
      await handler(request());
      assert.equal(error.mock.callCount(), 2, status);
    } finally {
      error.mock.restore();
    }
  }
});

test("any other 4xx from the store is a 503 that is never cached, not a miss", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    for (const status of [
      "401 Unauthorized",
      "402 Payment Required",
      "403 Forbidden",
      "408 Request Timeout",
      "410 Gone",
      "429 Too Many Requests",
      "451 Unavailable For Legal Reasons",
    ]) {
      const { handler } = handlerWith(refusingGet(status, () => true));
      const response = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(response.status, 503, status);
      assert.equal(response.headers.get("cache-control"), "no-store", status);
    }
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

const ADMIN_KEY = `${PREFIX}/@2.36/admin/index.html`;

/** The fixture store, failing the first `failures.length` reads of any key with those statuses in turn. */
function flakyGet(failures: string[], onRead?: (attempt: number) => void) {
  const inner: Getter = fakeGet(store).get;
  const calls: string[] = [];
  const get: Getter = async (pathname, options) => {
    calls.push(pathname);
    onRead?.(calls.length);
    const status = failures[calls.length - 1];
    if (status) throw new Error(`Vercel Blob: Failed to fetch blob: ${status}`);
    return inner(pathname, options);
  };
  return { get, calls };
}

function recordingSleep() {
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  return { sleep, waits };
}

function linesOf(fn: { mock: { calls: { arguments: unknown[] }[] } }): string[] {
  return fn.mock.calls.map((call) => call.arguments.map(String).join(" "));
}

test("a read the store fails with 429 is retried and served, logging the retry and no failure", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const getter = flakyGet(["429 Too Many Requests"]);
    const { sleep, waits } = recordingSleep();
    const { handler } = handlerWith(getter, { sleep });
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED);
    assert.equal(await response.text(), page.body);
    assert.deepEqual(getter.calls, [ADMIN_KEY, ADMIN_KEY]);
    assert.equal(waits.length, 1);
    assert.deepEqual(linesOf(warn), [
      `docs-router: archive read retry (status 429, attempt 1 of 3, key ${ADMIN_KEY})`,
    ]);
    assert.equal(error.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("a read the store fails with 500 twice is served on the third attempt, after short jittered waits", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const getter = flakyGet(["500 Internal Server Error", "500 Internal Server Error"]);
    const { sleep, waits } = recordingSleep();
    const { handler } = handlerWith(getter, { sleep });
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), page.body);
    assert.equal(getter.calls.length, 3);
    const [first = 0, second = 0] = waits;
    assert.equal(waits.length, 2);
    assert.ok(first >= 100 && first < 200, `first wait ${first}`);
    assert.ok(second >= 200 && second < 400, `second wait ${second}`);
    assert.match(linesOf(warn)[1] ?? "", /status 500, attempt 2 of 3/);
    assert.equal(error.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("a store that keeps failing transiently is given up on after two retries, with the same 503", async () => {
  for (const status of [
    "429 Too Many Requests",
    "500 Internal Server Error",
    "502 Bad Gateway",
    "503 Service Unavailable",
    "504 Gateway Timeout",
  ]) {
    const error = mock.method(console, "error", () => {});
    const warn = mock.method(console, "warn", () => {});
    try {
      const getter = flakyGet([status, status, status, status]);
      const { handler } = handlerWith(getter);
      const response = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(response.status, 503, status);
      assert.equal(response.headers.get("cache-control"), "no-store", status);
      assert.deepEqual(getter.calls, [ADMIN_KEY, ADMIN_KEY, ADMIN_KEY], status);
      assert.equal(warn.mock.callCount(), 2, status);
      assert.equal(error.mock.callCount(), 1, status);
      const failure = linesOf(error)[0] ?? "";
      assert.match(failure, /^docs-router: archive read failed /, status);
      assert.ok(failure.includes(`Failed to fetch blob: ${status}`), status);
    } finally {
      error.mock.restore();
      warn.mock.restore();
    }
  }
});

test("a key refusal, another 4xx, or a miss is never retried", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    for (const status of [
      "400 Bad Request",
      "414 URI Too Long",
      "401 Unauthorized",
      "403 Forbidden",
    ]) {
      const getter = refusingGet(status, () => true);
      const { handler } = handlerWith(getter);
      const response = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(response.status, 503, status);
      assert.deepEqual(getter.calls, [ADMIN_KEY], status);
    }
    const missing = fakeGet(store);
    const { handler } = handlerWith(missing);
    const response = await handler(new Request("https://docs.example/@2.36/nowhere/"));
    assert.equal(response.status, 404);
    assert.equal(new Set(missing.calls).size, missing.calls.length);
    assert.equal(warn.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("a read failed after the client disconnected is not retried or logged", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const client = new AbortController();
    const getter = flakyGet(["503 Service Unavailable"], () => client.abort());
    const { handler } = handlerWith(getter);
    const response = await handler(
      new Request("https://docs.example/@2.36/admin/", { signal: client.signal }),
    );
    assert.equal(response.status, 503);
    assert.deepEqual(getter.calls, [ADMIN_KEY]);
    assert.equal(warn.mock.callCount(), 0);
    assert.equal(error.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("a client that disconnects during the wait ends it at once, with no further read", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const client = new AbortController();
    const getter = flakyGet(["503 Service Unavailable"]);
    // The production wait, which must end when the request's signal aborts.
    const { handler } = handlerWith(getter, { sleep: undefined });
    const started = Date.now();
    const pending = handler(
      new Request("https://docs.example/@2.36/admin/", { signal: client.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    client.abort();
    const response = await pending;
    assert.equal(response.status, 503);
    assert.ok(Date.now() - started < 100, "the wait ended when the client left");
    assert.deepEqual(getter.calls, [ADMIN_KEY]);
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("retries never stretch a read past the headers timeout", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const getter = flakyGet(["503 Service Unavailable", "503 Service Unavailable"]);
    const never = (_ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    const { handler } = handlerWith(getter, { headersTimeoutMs: 20, sleep: never });
    const started = Date.now();
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    assert.ok(Date.now() - started < 1_000, "answered at the timeout, not after it");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(getter.calls, [ADMIN_KEY], "no attempt starts after the timeout");
    assert.deepEqual(
      linesOf(error).map((line) => line.includes("the store did not answer within 20 ms")),
      [true],
    );
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

/** The fixture store, never answering the first `hangs` reads; `honoursSignal` makes a hung read reject when its signal aborts. */
function hangingGet(hangs: number, honoursSignal: boolean) {
  const inner: Getter = fakeGet(store).get;
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const get: Getter = async (pathname, options) => {
    calls.push(pathname);
    signals.push(options.abortSignal as AbortSignal);
    if (calls.length > hangs) return inner(pathname, options);
    return new Promise((_, reject) => {
      if (honoursSignal) {
        options.abortSignal?.addEventListener("abort", () => reject(options.abortSignal?.reason));
      }
    });
  };
  return { get, calls, signals };
}

test("an attempt whose getter rejects with its own abort error first still counts as a timeout", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const inner: Getter = fakeGet(store).get;
    const calls: string[] = [];
    // Not async, so the abort rejection reaches the race before the timer's own.
    const get: Getter = (pathname, options) => {
      calls.push(pathname);
      if (calls.length > 1) return inner(pathname, options);
      return new Promise((_, reject) => {
        options.abortSignal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    };
    const { handler } = handlerWith(
      { get, calls },
      { headersTimeoutMs: 1_000, attemptTimeoutMs: 20 },
    );
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [ADMIN_KEY, ADMIN_KEY]);
    assert.deepEqual(linesOf(warn), [
      `docs-router: archive read retry (status timeout, attempt 1 of 3, key ${ADMIN_KEY})`,
    ]);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

for (const honoursSignal of [true, false]) {
  test(`an attempt the store does not answer in time is cancelled and retried (getter ${honoursSignal ? "honours" : "ignores"} its signal)`, async () => {
    const error = mock.method(console, "error", () => {});
    const warn = mock.method(console, "warn", () => {});
    try {
      const getter = hangingGet(1, honoursSignal);
      const { handler } = handlerWith(getter, { headersTimeoutMs: 1_000, attemptTimeoutMs: 20 });
      const response = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(response.status, 200);
      assert.equal(await response.text(), page.body);
      assert.deepEqual(getter.calls, [ADMIN_KEY, ADMIN_KEY]);
      assert.equal(getter.signals[0]?.aborted, true, "the hung attempt is cancelled");
      assert.equal(getter.signals[1]?.aborted, false);
      assert.deepEqual(linesOf(warn), [
        `docs-router: archive read retry (status timeout, attempt 1 of 3, key ${ADMIN_KEY})`,
      ]);
      assert.equal(error.mock.callCount(), 0);
    } finally {
      error.mock.restore();
      warn.mock.restore();
    }
  });
}

test("a read whose every attempt times out gets the 503 once the retries run out", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const getter = hangingGet(3, true);
    const { handler } = handlerWith(getter, { headersTimeoutMs: 1_000, attemptTimeoutMs: 10 });
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    assert.deepEqual(getter.calls, [ADMIN_KEY, ADMIN_KEY, ADMIN_KEY]);
    assert.equal(warn.mock.callCount(), 2);
    assert.deepEqual(
      linesOf(error).map((line) =>
        line.includes("the store did not answer within 10 ms on any of 3 attempts"),
      ),
      [true],
    );
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("the headers timeout still bounds attempts that each time out", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const getter = hangingGet(3, true);
    const { handler } = handlerWith(getter, { headersTimeoutMs: 50, attemptTimeoutMs: 40 });
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(getter.calls, [ADMIN_KEY, ADMIN_KEY], "no attempt starts after the timeout");
    assert.deepEqual(
      linesOf(error).map((line) => line.includes("the store did not answer within 50 ms")),
      [true],
    );
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("a store refusal of a version's redirects object is logged and the miss is never cached", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const { handler } = handlerWith(
      refusingGet("400 Bad Request", (key) => key.endsWith("/_redirects.json")),
    );
    const response = await handler(new Request("https://docs.example/@2.36/gone/"));
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(error.mock.callCount() >= 1);
  } finally {
    error.mock.restore();
  }
});

test("a manifest failure degrades to the same 503", async () => {
  const { handler } = handlerWith(fakeGet(store), {
    reader: {
      read: async () => {
        throw new Error("store down");
      },
    },
  });
  const response = await handler(new Request("https://docs.example/@2.36/admin/"));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("a store that never answers is given up on after the headers timeout, with the same 503", async () => {
  const signals: AbortSignal[] = [];
  const hanging = {
    get: ((_pathname: string, options: { abortSignal: AbortSignal }) => {
      signals.push(options.abortSignal);
      return new Promise(() => {});
    }) as never,
    calls: [],
  };
  const error = mock.method(console, "error", () => {});
  try {
    const { handler } = handlerWith(hanging, { headersTimeoutMs: 20 });
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    // The read the router gave up on is cancelled, not left running.
    assert.equal(signals[0]?.aborted, true);
    assert.equal(error.mock.callCount(), 1);
  } finally {
    error.mock.restore();
  }
});

test("the headers timeout never cuts off a body that is still streaming", async () => {
  const signals: AbortSignal[] = [];
  let push: ((chunk: string) => void) | undefined;
  let end: (() => void) | undefined;
  const slowBody = {
    get: (async (_pathname: string, options: { abortSignal: AbortSignal }) => {
      signals.push(options.abortSignal);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (chunk) => controller.enqueue(new TextEncoder().encode(chunk));
          end = () => controller.close();
        },
      });
      return { statusCode: 200, stream, blob: { contentType: "text/html", etag: '"e1"' } };
    }) as never,
    calls: [],
  };
  const { handler } = handlerWith(slowBody, { headersTimeoutMs: 20, attemptTimeoutMs: 10 });
  const response = await handler(new Request("https://docs.example/@2.36/admin/"));
  assert.equal(response.status, 200);
  push?.("<html>");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(signals[0]?.aborted, false);
  push?.("</html>");
  end?.();
  assert.equal(await response.text(), "<html></html>");
});

test("a client that disconnects cancels the store read and gets the 503 without an unhandled error", async () => {
  const signals: AbortSignal[] = [];
  const honouring = {
    get: ((_pathname: string, options: { abortSignal: AbortSignal }) => {
      signals.push(options.abortSignal);
      return new Promise((_, reject) => {
        options.abortSignal.addEventListener("abort", () => reject(options.abortSignal.reason));
      });
    }) as never,
    calls: [],
  };
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const error = mock.method(console, "error", () => {});
  try {
    const client = new AbortController();
    const { handler } = handlerWith(honouring, { headersTimeoutMs: 1_000 });
    const pending = handler(
      new Request("https://docs.example/@2.36/admin/", { signal: client.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    client.abort();
    const response = await pending;
    assert.equal(response.status, 503);
    assert.equal(signals[0]?.aborted, true);
    // Not reported as a store failure: the client cancelled the read.
    assert.equal(error.mock.callCount(), 0);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(unhandled, []);
  } finally {
    error.mock.restore();
    process.off("unhandledRejection", onUnhandled);
  }
});

test("the sitemap is served from the mainline at the base path, as XML, and from no other version", async () => {
  const sitemap = '<?xml version="1.0" encoding="UTF-8"?><urlset/>';
  const withSitemap = {
    ...store,
    [`${MAINLINE_PREFIX}/docs/sitemap.xml`]: {
      body: sitemap,
      contentType: "application/xml; charset=utf-8",
      etag: '"x1"',
    },
  };
  const { handler, calls } = handlerWith(fakeGet(withSitemap), { basePath: "/docs" });
  const served = await handler(new Request("https://docs.example/docs/sitemap.xml"));
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "application/xml; charset=utf-8");
  assert.equal(served.headers.get("x-content-type-options"), "nosniff");
  assert.equal(served.headers.get("content-security-policy"), "sandbox; frame-ancestors 'self'");
  assert.equal(served.headers.get("cache-control"), SHORT_LIVED);
  assert.equal(await served.text(), sitemap);
  assert.equal(calls[0], `${MAINLINE_PREFIX}/docs/sitemap.xml`);
  const versioned = await handler(new Request("https://docs.example/docs/v2.36/sitemap.xml"));
  assert.equal(versioned.status, 404);
  assert.ok(
    calls.includes(`${PREFIX}/docs/@2.36/sitemap.xml`),
    "the request went to 2.36's own archive, not the mainline's",
  );
});

test("a version a cold reader dropped as malformed gets a not-found page that is never cached", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const cold = createManifestReader({
      getAll: async () => ({
        ...items,
        [lineKey("2.36")]: { ...(items[lineKey("2.36")] as object), sha: "not-a-sha" },
      }),
      onInvalidItem: () => {},
    });
    const { handler } = handlerWith(fakeGet(store), { reader: cold });
    const dropped = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(dropped.status, 404);
    assert.equal(dropped.headers.get("cache-control"), "no-store");
    const unknown = await handler(new Request("https://docs.example/@2.30/admin/"));
    assert.equal(unknown.status, 404);
    assert.equal(unknown.headers.get("cache-control"), SHORT_LIVED);
    const mainline = await handler(new Request("https://docs.example/"));
    assert.equal(mainline.status, 200);
    assert.equal(mainline.headers.get("cache-control"), SHORT_LIVED);
  } finally {
    error.mock.restore();
  }
});

const STORE_ORIGIN = "https://abc123.private.blob.vercel-storage.com";
const scannedManifest = parseManifestItems({
  ...items,
  [lineKey("2.38")]: {
    id: "2.38",
    label: "v2.38",
    ref: "release/2.38",
    sha: "b".repeat(40),
    deployment: `${STORE_ORIGIN}/versions/2.38/${"b".repeat(40)}`,
    publishedAt: "2026-09-04T10:17:00Z",
  },
  [tagKey("2.38.1")]: {
    id: "2.38.1",
    line: "2.38",
    ref: "v2.38.1",
    sha: "c".repeat(40),
    deployment: `${STORE_ORIGIN}/versions/2.38.1/${"c".repeat(40)}`,
    publishedAt: "2026-09-04T10:18:00Z",
  },
});
const scannedReader: ManifestReader = {
  read: async () => ({ manifest: scannedManifest, fetchedAt: Date.now() }),
};

test("a path no archive object can have is the plain 404, cached like one, without a store read", async () => {
  const plain = notFoundResponse();
  const plainBody = await plain.text();
  for (const path of [
    "/.env",
    "/.env.production",
    "/.aws/credentials",
    "/.git/config",
    "/admin/.git/HEAD",
    "/.well-known/security.txt",
    "/..../..../..../proc/self/environ",
    "/wp-login.php",
    "/wp-admin/setup-config.php",
    "/backup.sql",
    "/config.PHP",
    "/app.env",
    "/@2.36/.env",
    "/@2.36/admin/x.php",
    "/v2.38/.env",
    "/v2.38/admin/.aws/credentials",
    "/@v2.38.1/x.php",
    "/@v2.38.1/dump.sql",
  ]) {
    for (const method of ["GET", "HEAD"]) {
      const { handler, calls } = handlerWith(fakeGet(store), { reader: scannedReader });
      const response = await handler(new Request(`https://docs.example${path}`, { method }));
      assert.equal(response.status, 404, `${method} ${path}`);
      assert.deepEqual(calls, [], `${method} ${path}`);
      for (const name of [
        "content-type",
        "cache-control",
        "cdn-cache-control",
        "content-security-policy",
        "x-content-type-options",
      ]) {
        assert.equal(response.headers.get(name), plain.headers.get(name), `${path} ${name}`);
      }
      assert.equal(response.headers.get("cache-control"), SHORT_LIVED, path);
      if (method === "GET") assert.equal(await response.text(), plainBody, path);
    }
  }
});

test("a path no archive object can have logs nothing", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  const log = mock.method(console, "log", () => {});
  try {
    const { handler } = handlerWith();
    await handler(new Request("https://docs.example/.env"));
    await handler(new Request("https://docs.example/@2.36/wp-login.php"));
    assert.equal(error.mock.callCount() + warn.mock.callCount() + log.mock.callCount(), 0);
  } finally {
    error.mock.restore();
    warn.mock.restore();
    log.mock.restore();
  }
});

test("pages and every kind of file an export holds are still read from the store", async () => {
  const object = (body: string, contentType: string): Stored => ({
    body,
    contentType,
    etag: '"x"',
  });
  const files: Record<string, Stored> = {
    ...store,
    [`${MAINLINE_PREFIX}/admin/index.html`]: object("<html>admin</html>", "text/html"),
    [`${MAINLINE_PREFIX}/admin/__next._tree.txt`]: object("tree", "text/plain"),
    [`${MAINLINE_PREFIX}/admin/users.md`]: object("# Users", "text/markdown"),
    [`${MAINLINE_PREFIX}/api/search`]: object("[]", "application/json"),
    [`${MAINLINE_PREFIX}/sitemap.xml`]: object("<urlset/>", "application/xml"),
    [`${MAINLINE_PREFIX}/favicon-dark.svg`]: object("<svg/>", "image/svg+xml"),
    [`${MAINLINE_PREFIX}/favicon-light.png`]: object("png", "image/png"),
    [`${MAINLINE_PREFIX}/_next/static/media/geist.woff2`]: object("font", "font/woff2"),
    [`${MAINLINE_PREFIX}/images/stun2.1.png`]: object("png", "image/png"),
    [`${PREFIX}/@2.36/favicon.ico`]: object("ico", "image/x-icon"),
  };
  for (const [path, key] of [
    ["/admin", `${MAINLINE_PREFIX}/admin/index.html`],
    ["/admin/__next._tree.txt", `${MAINLINE_PREFIX}/admin/__next._tree.txt`],
    ["/admin/users.md", `${MAINLINE_PREFIX}/admin/users.md`],
    ["/api/search", `${MAINLINE_PREFIX}/api/search`],
    ["/sitemap.xml", `${MAINLINE_PREFIX}/sitemap.xml`],
    ["/favicon-dark.svg", `${MAINLINE_PREFIX}/favicon-dark.svg`],
    ["/favicon-light.png", `${MAINLINE_PREFIX}/favicon-light.png`],
    ["/_next/static/media/geist.woff2", `${MAINLINE_PREFIX}/_next/static/media/geist.woff2`],
    ["/images/stun2.1.png", `${MAINLINE_PREFIX}/images/stun2.1.png`],
    ["/@2.36/admin/", `${PREFIX}/@2.36/admin/index.html`],
    ["/@2.36/images/upper.SVG", `${PREFIX}/@2.36/images/upper.SVG`],
    ["/@2.36/_next/static/chunks/a.js", `${PREFIX}/@2.36/_next/static/chunks/a.js`],
    ["/@2.36/favicon.ico", `${PREFIX}/@2.36/favicon.ico`],
  ]) {
    const { handler, calls } = handlerWith(fakeGet(files));
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 200, path);
    assert.deepEqual(calls, [key], path);
  }
});

test("a miss with a shape the archive can hold still gets the version's own not-found page", async () => {
  for (const path of ["/@2.36/images/missing.png", "/@2.36/no-such-page"]) {
    const { handler, calls } = handlerWith();
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), "<html>2.36 not found</html>", path);
    assert.ok(calls.includes(`${PREFIX}/_not-found/index.html`), path);
  }
});

function recordingReporter() {
  const reports: { kind: StoreFailureKind; error: unknown }[] = [];
  const report: StoreFailureReporter = (kind, error) => {
    reports.push({ kind, error });
  };
  return { report, reports };
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    return await run();
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
}

test("a failed archive read is reported as an archive-read failure, and still logged", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const { report, reports } = recordingReporter();
    const { handler } = handlerWith(
      refusingGet("403 Forbidden", () => true),
      {
        reportStoreFailure: report,
      },
    );
    const response = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    assert.deepEqual(
      reports.map(({ kind }) => kind),
      ["archive-read"],
    );
    assert.match(linesOf(error)[0] ?? "", /^docs-router: archive read failed /);
  } finally {
    error.mock.restore();
  }
});

test("a failed not-found page read is reported as a not-found-page-read failure", async () => {
  const { report, reports } = recordingReporter();
  const { handler } = handlerWith(
    refusingGet("403 Forbidden", (key) => key.endsWith("/_not-found/index.html")),
    { reportStoreFailure: report },
  );
  const response = await quietly(() => handler(new Request("https://docs.example/@2.36/nope/")));
  assert.equal(response.status, 404);
  assert.ok(reports.length > 0);
  assert.ok(reports.every(({ kind }) => kind === "not-found-page-read"));
});

test("a miss, a key refusal and a disconnected client are not reported", async () => {
  const { report, reports } = recordingReporter();
  await quietly(async () => {
    await handlerWith(fakeGet(store), { reportStoreFailure: report }).handler(
      new Request("https://docs.example/@2.36/nowhere/"),
    );
    await handlerWith(
      refusingGet("414 URI Too Long", () => true),
      {
        reportStoreFailure: report,
      },
    ).handler(new Request("https://docs.example/@2.36/admin/"));
    const aborted = new AbortController();
    aborted.abort();
    await handlerWith(
      refusingGet("403 Forbidden", () => true),
      {
        reportStoreFailure: report,
      },
    ).handler(new Request("https://docs.example/@2.36/admin/", { signal: aborted.signal }));
  });
  assert.deepEqual(reports, []);
});

test("a reporter that throws never changes the 503 or the not-found page", async () => {
  const throwing: StoreFailureReporter = () => {
    throw new Error("reporting broke");
  };
  const failing = () => refusingGet("403 Forbidden", () => true);
  const baseline = await quietly(() =>
    handlerWith(failing()).handler(new Request("https://docs.example/@2.36/admin/")),
  );
  const reported = await quietly(() =>
    handlerWith(failing(), { reportStoreFailure: throwing }).handler(
      new Request("https://docs.example/@2.36/admin/"),
    ),
  );
  assert.equal(reported.status, 503);
  assert.deepEqual([...reported.headers], [...baseline.headers]);
  assert.equal(await reported.text(), await baseline.text());

  const notFound = await quietly(() =>
    handlerWith(
      refusingGet("403 Forbidden", (key) => key.endsWith("/_not-found/index.html")),
      { reportStoreFailure: throwing },
    ).handler(new Request("https://docs.example/@2.36/nope/")),
  );
  assert.equal(notFound.status, 404);
});

test("a Sentry capture that throws never changes the 503", async () => {
  const report = createStoreFailureReporter({
    enabled: true,
    capture: () => {
      throw new Error("sdk broke");
    },
    flush: async () => true,
    after: () => {},
  });
  const response = await quietly(() =>
    handlerWith(
      refusingGet("403 Forbidden", () => true),
      { reportStoreFailure: report },
    ).handler(new Request("https://docs.example/@2.36/admin/")),
  );
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "Documentation is temporarily unavailable.");
});

test("a report from a hostile request carries none of its path, key or query", async () => {
  const captured: StoreFailureEvent[] = [];
  const report = createStoreFailureReporter({
    enabled: true,
    capture: (_message, event) => {
      captured.push(event);
    },
    flush: async () => true,
    after: () => {},
  });
  const leaky: Getter = async (pathname) => {
    throw new TypeError(`fetch failed: https://abc123.private.blob.vercel-storage.com/${pathname}`);
  };
  await quietly(() =>
    handlerWith({ get: leaky, calls: [] }, { reportStoreFailure: report }).handler(
      new Request("https://docs.example/@2.36/%3Cscript%3Eevil%3C%2Fscript%3E?token=secret"),
    ),
  );
  assert.equal(captured.length, 1);
  const sent = JSON.stringify(captured);
  for (const fragment of ["script", "evil", "token", "secret", PREFIX, "blob.vercel-storage"]) {
    assert.ok(!sent.includes(fragment), fragment);
  }
});

test("a store that never answers is reported with the timeout status", async () => {
  const captured: StoreFailureEvent[] = [];
  const report = createStoreFailureReporter({
    enabled: true,
    capture: (_message, event) => {
      captured.push(event);
    },
    flush: async () => true,
    after: () => {},
  });
  const hanging: Getter = () => new Promise(() => {});
  const response = await quietly(() =>
    handlerWith(
      { get: hanging, calls: [] },
      { headersTimeoutMs: 20, reportStoreFailure: report },
    ).handler(new Request("https://docs.example/@2.36/admin/")),
  );
  assert.equal(response.status, 503);
  assert.equal(captured[0]?.tags["store.status"], "timeout");
  assert.equal(captured[0]?.tags["failure.kind"], "archive-read");
});

const json = (body: string): Stored => ({ body, contentType: "application/json", etag: '"i"' });

/** An `_objects.json` that records every fixture object under `prefix`, as the publisher writes it. */
function objectIndexOf(prefix: string, objects: Record<string, Stored>): Stored {
  const files = Object.keys(objects)
    .filter((key) => key.startsWith(`${prefix}/`))
    .map((key) => [key.slice(prefix.length + 1), { sha256: "0".repeat(64), bytes: 1 }]);
  return json(JSON.stringify({ version: 1, files: Object.fromEntries(files) }));
}

const indexedStore: Record<string, Stored> = {
  ...store,
  [`${PREFIX}/_objects.json`]: objectIndexOf(PREFIX, store),
  [`${MAINLINE_PREFIX}/_objects.json`]: objectIndexOf(MAINLINE_PREFIX, store),
};

/** Whether a store read was for a page or file a request named, not a version's own bookkeeping. */
const isObjectRead = (key: string) =>
  !/\/(_objects\.json|_redirects\.json|_not-found\/index\.html)$/.test(key);

// Paths from a scanner burst that reached the store, one per kind seen.
const burst = [
  "/settings/billing",
  "/webhooks",
  "/login",
  "/swagger",
  "/api-keys",
  "/billing",
  "/pricing",
  "/docs/admin/templates/",
  "/config.json",
  "/swagger.json",
  "/api/v1/config.json",
  "/main.js",
  "/static/js/main.js",
  "/env.js",
  "/security.txt",
  "/humans.txt",
  "/sitemap.xml",
  "/@2.36/login",
  "/@2.36/config.json",
  "/@2.36/static/js/app.js",
];

test("with an index, a path it does not list never reaches the store and gets the not-found page", async () => {
  const { handler, calls } = handlerWith(fakeGet(indexedStore), { objectIndex: undefined });
  for (const path of burst) {
    assert.ok(couldBeArchiveObject(path), `${path} passes the extension filter`);
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED, path);
    const expected = path.startsWith("/@2.36/") ? "2.36" : "mainline";
    assert.equal(await response.text(), `<html>${expected} not found</html>`, path);
  }
  assert.deepEqual(calls.filter(isObjectRead), []);
  assert.deepEqual(
    calls.filter((key) => key.endsWith("/_objects.json")),
    [`${MAINLINE_PREFIX}/_objects.json`, `${PREFIX}/_objects.json`],
  );
});

test("with an index, the paths it lists are served exactly as without one", async () => {
  for (const [path, body] of [
    ["/@2.36/admin/", page.body],
    ["/@2.36/admin", page.body],
    ["/@2.36/images/logo.svg", "<svg/>"],
    ["/@2.36/_next/static/chunks/a.js", "export {};"],
    ["/", "<html>home</html>"],
  ] as const) {
    const indexed = await handlerWith(fakeGet(indexedStore), { objectIndex: undefined }).handler(
      new Request(`https://docs.example${path}`),
    );
    const plain = await handlerWith(fakeGet(store)).handler(
      new Request(`https://docs.example${path}`),
    );
    assert.equal(indexed.status, 200, path);
    assert.deepEqual([...indexed.headers], [...plain.headers], path);
    assert.equal(await indexed.text(), body, path);
  }
});

test("with an index, a conditional read of a listed page still answers 304", async () => {
  const { handler } = handlerWith(fakeGet(indexedStore), { objectIndex: undefined });
  const response = await handler(
    new Request("https://docs.example/@2.36/admin/", { headers: { "if-none-match": page.etag } }),
  );
  assert.equal(response.status, 304);
});

test("a version's own fingerprinted assets are read even when its index does not list them yet", async () => {
  const republished = {
    ...indexedStore,
    [`${PREFIX}/@2.36/_next/static/chunks/new.js`]: {
      body: "export const fresh = 1;",
      contentType: "text/javascript; charset=utf-8",
      etag: '"j2"',
    },
  };
  const { handler } = handlerWith(fakeGet(republished), { objectIndex: undefined });
  const response = await handler(
    new Request("https://docs.example/@2.36/_next/static/chunks/new.js"),
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "export const fresh = 1;");
});

test("a _next/static path anywhere but the prefix root or after the version segment is checked against the index", async () => {
  const republished = {
    ...indexedStore,
    [`${MAINLINE_PREFIX}/_next/static/chunks/new.js`]: {
      body: "export const fresh = 1;",
      contentType: "text/javascript; charset=utf-8",
      etag: '"j3"',
    },
  };
  const { handler, calls } = handlerWith(fakeGet(republished), { objectIndex: undefined });
  for (const path of [
    "/a/_next/static/x.js",
    "/a/b/_next/static/x.js",
    "/@2.36/a/_next/static/x.js",
  ]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
  }
  assert.deepEqual(calls.filter(isObjectRead), []);
  const root = await handler(new Request("https://docs.example/_next/static/chunks/new.js"));
  assert.equal(root.status, 200);
  assert.equal(await root.text(), "export const fresh = 1;");
});

test("under a base path, a version's own fingerprinted assets still skip the index and others are checked", async () => {
  const chunk = { body: "export const fresh = 1;", contentType: "text/javascript; charset=utf-8" };
  const republished = {
    ...indexedStore,
    [`${MAINLINE_PREFIX}/docs/_next/static/chunks/new.js`]: { ...chunk, etag: '"j4"' },
    [`${PREFIX}/docs/@2.36/_next/static/chunks/new.js`]: { ...chunk, etag: '"j5"' },
  };
  const { handler, calls } = handlerWith(fakeGet(republished), {
    basePath: "/docs",
    objectIndex: undefined,
  });
  for (const path of [
    "/docs/_next/static/chunks/new.js",
    "/docs/v2.36/_next/static/chunks/new.js",
  ]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), "export const fresh = 1;", path);
  }
  const before = calls.filter(isObjectRead).length;
  for (const path of ["/docs/a/_next/static/x.js", "/docs/a/b/_next/static/x.js"]) {
    const response = await handler(new Request(`https://docs.example${path}`));
    assert.equal(response.status, 404, path);
  }
  assert.equal(calls.filter(isObjectRead).length, before);
});

test("without an index, every miss is read from the store as before, and the index is asked for once", async () => {
  const { handler, calls } = handlerWith(fakeGet(store), { objectIndex: undefined });
  for (let i = 0; i < 3; i++) {
    const response = await handler(new Request("https://docs.example/@2.36/login"));
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "<html>2.36 not found</html>");
  }
  assert.deepEqual(calls.filter(isObjectRead), Array(3).fill(`${PREFIX}/@2.36/login/index.html`));
  assert.deepEqual(
    calls.filter((key) => key.endsWith("/_objects.json")),
    [`${PREFIX}/_objects.json`],
  );
  const served = await handler(new Request("https://docs.example/@2.36/admin/"));
  assert.equal(served.status, 200);
});

test("an invalid, wrong-version or oversized index falls back to reading the store", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    for (const bad of [
      json("{"),
      json(JSON.stringify({ version: 2, files: {} })),
      json(JSON.stringify({ version: 1, files: ["@2.36/admin/index.html"] })),
      json("x".repeat(16 * 1024 * 1024 + 1)),
    ]) {
      const { handler, calls } = handlerWith(
        fakeGet({ ...store, [`${PREFIX}/_objects.json`]: bad }),
        { objectIndex: undefined },
      );
      const served = await handler(new Request("https://docs.example/@2.36/admin/"));
      assert.equal(served.status, 200);
      const missed = await handler(new Request("https://docs.example/@2.36/login"));
      assert.equal(missed.status, 404);
      assert.deepEqual(calls.filter(isObjectRead), [ADMIN_KEY, `${PREFIX}/@2.36/login/index.html`]);
    }
  } finally {
    error.mock.restore();
  }
});

test("a store failure reading the index serves the page from the store, never a 503", async () => {
  const error = mock.method(console, "error", () => {});
  const warn = mock.method(console, "warn", () => {});
  try {
    const inner: Getter = fakeGet(indexedStore).get;
    const calls: string[] = [];
    const get: Getter = async (pathname, options) => {
      calls.push(pathname);
      if (pathname.endsWith("/_objects.json")) {
        throw new Error("Vercel Blob: Failed to fetch blob: 500 Internal Server Error");
      }
      return inner(pathname, options);
    };
    const { handler } = handlerWith({ get, calls }, { objectIndex: undefined });
    const served = await handler(new Request("https://docs.example/@2.36/admin/"));
    assert.equal(served.status, 200);
    assert.equal(await served.text(), page.body);
    const missed = await handler(new Request("https://docs.example/@2.36/login"));
    assert.equal(missed.status, 404);
    assert.equal(await missed.text(), "<html>2.36 not found</html>");
    assert.deepEqual(calls.filter(isObjectRead), [ADMIN_KEY, `${PREFIX}/@2.36/login/index.html`]);
  } finally {
    error.mock.restore();
    warn.mock.restore();
  }
});

test("under a base path, /api/feedback goes to the feedback handler ahead of the method check", async () => {
  const getter = fakeGet(store);
  const seen: string[] = [];
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => getter.get,
    basePath: "/beta-docs",
    feedback: async (request) => {
      seen.push(request.method);
      return new Response(null, { status: 204 });
    },
    objectIndex: noObjectIndex,
  });
  const post = await handler(
    new Request("https://docs.example/beta-docs/api/feedback", { method: "POST" }),
  );
  assert.equal(post.status, 204);
  const slashed = await handler(
    new Request("https://docs.example/beta-docs/api/feedback/", { method: "POST" }),
  );
  assert.equal(slashed.status, 204);
  const get = await handler(new Request("https://docs.example/beta-docs/api/feedback"));
  assert.equal(get.status, 204);
  assert.deepEqual(seen, ["POST", "POST", "GET"]);
  assert.equal(getter.calls.length, 0);
});

test("a POST elsewhere under the base path is still refused with Allow: GET, HEAD", async () => {
  const getter = fakeGet(store);
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => getter.get,
    basePath: "/beta-docs",
    feedback: async () => new Response(null, { status: 204 }),
    objectIndex: noObjectIndex,
  });
  const response = await handler(
    new Request("https://docs.example/beta-docs/anything-else", { method: "POST" }),
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
});

test("without a feedback handler, /api/feedback under the base path is a plain 404", async () => {
  const { handler } = handlerWith(fakeGet(store), { basePath: "/beta-docs" });
  const response = await handler(
    new Request("https://docs.example/beta-docs/api/feedback", { method: "POST" }),
  );
  assert.equal(response.status, 404);
});
