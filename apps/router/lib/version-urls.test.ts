import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  type Manifest,
  type ManifestReader,
  lineKey,
  parseManifestItems,
  tagKey,
} from "@coder/docs-manifest";
import { SHORT_LIVED } from "./archive.js";
import { createArchiveHandler, redirectOrNotFound } from "./archive-handler.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const prefix = (id: string) => `versions/${id}/${SHA}`;
const published = { sha: SHA, publishedAt: "2026-09-30T10:00:00Z" };

const items: Record<string, unknown> = {
  [lineKey("2.37")]: {
    ...published,
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    deployment: `${STORE}/${prefix("2.37")}`,
  },
  [lineKey("2.38")]: {
    ...published,
    id: "2.38",
    label: "v2.38",
    ref: "release/2.38",
    deployment: `${STORE}/${prefix("2.38")}`,
  },
  [tagKey("2.38.1")]: {
    ...published,
    id: "2.38.1",
    line: "2.38",
    ref: "v2.38.1",
    deployment: `${STORE}/${prefix("2.38.1")}`,
  },
  [DEV_KEY]: { ...published, id: "main", ref: "main", deployment: `${STORE}/${prefix("main")}` },
  mainline: "2.37",
};
const manifest = parseManifestItems(items);

// The archives as they are stored today: the mainline at the base path, every
// other version under its `@<id>` segment.
const pages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/get-started/index.html`]: "2.37 get-started",
  [`${prefix("2.37")}/beta-docs/index.html`]: "2.37 home",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.38")}/beta-docs/@2.38/get-started/index.html`]: "2.38 get-started",
  [`${prefix("2.38")}/beta-docs/@2.38/index.html`]: "2.38 home",
  [`${prefix("2.38")}/beta-docs/@2.38/_next/static/chunks/a.js`]: "2.38 chunk",
  [`${prefix("2.38")}/beta-docs/_not-found/index.html`]: "2.38 not found",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/get-started/index.html`]: "2.38.1 get-started",
  [`${prefix("main")}/beta-docs/@main/get-started/index.html`]: "main get-started",
};

function handler(current: Manifest, store: Record<string, string>) {
  const reader: ManifestReader = {
    read: async () => ({ manifest: current, fetchedAt: Date.now() }),
  };
  const calls: string[] = [];
  const get = async (pathname: string) => {
    calls.push(pathname);
    const body = store[pathname];
    if (body === undefined) return null;
    const contentType = pathname.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8";
    return {
      statusCode: 200,
      stream: new Blob([body]).stream(),
      blob: { contentType, etag: '"e"', size: body.length },
    };
  };
  const serve = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
  });
  return { serve, calls };
}

async function fetchPath(path: string, current = manifest, store = pages) {
  const { serve, calls } = handler(current, store);
  const response = await serve(
    new Request(`https://docs.example/beta-docs${path}`, { redirect: "manual" }),
  );
  return { response, body: await response.text(), calls };
}

test("the mainline serves the same page at its v-prefix and at the root, with no redirect", async () => {
  for (const path of ["/get-started/", "/v2.37/get-started/", "/v2.37/get-started"]) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, "2.37 get-started", path);
  }
  for (const path of ["/v2.37/", "/v2.37"]) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 200, path);
    assert.equal(body, "2.37 home", path);
  }
});

test("a line, a tag, and main serve in canonical form from today's @<id> objects", async () => {
  const cases: Array<[string, string]> = [
    ["/v2.38/get-started/", "2.38 get-started"],
    ["/v2.38/get-started", "2.38 get-started"],
    ["/v2.38", "2.38 home"],
    ["/v2.38/", "2.38 home"],
    ["/v2.38/_next/static/chunks/a.js", "2.38 chunk"],
    ["/@v2.38.1/get-started/", "2.38.1 get-started"],
    ["/@main/get-started/", "main get-started"],
  ];
  for (const [path, expected] of cases) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, expected, path);
  }
});

test("a canonical asset path keeps the immutable rule the @<id> path gets", async () => {
  const canonical = (await fetchPath("/v2.38/_next/static/chunks/a.js")).response;
  const old = (await fetchPath("/@2.38/_next/static/chunks/a.js")).response;
  assert.equal(canonical.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(canonical.headers.get("cache-control"), old.headers.get("cache-control"));
});

test("beta's old @<id> forms keep serving, since published pages still link to them", async () => {
  const cases: Array<[string, string]> = [
    ["/@2.38/get-started/", "2.38 get-started"],
    ["/@2.38.1/get-started/", "2.38.1 get-started"],
    ["/@2.37/get-started/", "2.37 get-started"],
  ];
  for (const [path, expected] of cases) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 200, path);
    assert.equal(body, expected, path);
  }
});

test("the classic-only forms redirect once to the line's canonical form, keeping the query", async () => {
  const cases: Array<[string, string]> = [
    ["/@v2.38/get-started/", "/beta-docs/v2.38/get-started/"],
    ["/@v2.38/get-started", "/beta-docs/v2.38/get-started"],
    ["/@v2.38", "/beta-docs/v2.38"],
    ["/@v2.37/get-started/", "/beta-docs/v2.37/get-started/"],
    ["/@release%2F2.38/get-started/", "/beta-docs/v2.38/get-started/"],
    ["/@release%2f2.37/get-started/?x=1", "/beta-docs/v2.37/get-started/?x=1"],
    ["/@release/2.38/get-started", "/beta-docs/v2.38/get-started"],
    ["/@release%2F2.38", "/beta-docs/v2.38"],
    ["/@release/2.38", "/beta-docs/v2.38"],
  ];
  for (const [path, location] of cases) {
    const { response, calls } = await fetchPath(path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get("location"), location, path);
    assert.equal(response.headers.get("cache-control"), SHORT_LIVED, path);
    assert.deepEqual(calls, [], path);
    const followed = await fetchPath(location.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, location);
  }
});

test("a query is carried as it came, a backslash or a // in it included", async () => {
  const cases: Array<[string, string]> = [
    ["/@v2.38/get-started/?x=\\y", "/beta-docs/v2.38/get-started/?x=\\y"],
    ["/@release%2F2.37/get-started/?x=\\y", "/beta-docs/v2.37/get-started/?x=\\y"],
    [
      "/@v2.38/get-started/?next=//evil.example",
      "/beta-docs/v2.38/get-started/?next=//evil.example",
    ],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get("location"), location, path);
  }
});

test("a HEAD request for a classic-only form gets the same redirect", async () => {
  const { serve, calls } = handler(manifest, pages);
  const response = await serve(
    new Request("https://docs.example/beta-docs/@v2.38/get-started/", {
      method: "HEAD",
      redirect: "manual",
    }),
  );
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "/beta-docs/v2.38/get-started/");
  assert.deepEqual(calls, []);
});

test("a redirect target the guard refuses gets the not-found page, never a 500", async () => {
  const notFound = async () => new Response("not found", { status: 404 });
  for (const location of ["/a\\b", "//evil.example/x"]) {
    const response = await redirectOrNotFound(location, notFound);
    assert.equal(response.status, 404, location);
    assert.equal(response.headers.has("location"), false, location);
  }
  assert.equal((await redirectOrNotFound("/a?x=\\y", notFound)).status, 301);
});

test("a classic-only form for an unknown line, or with an unsafe rest, gets the not-found page", async () => {
  for (const path of [
    "/@v2.99/get-started/",
    "/@release%2F2.99/get-started/",
    "/@release/2.99/get-started/",
    "/@release%2F2.38.1/get-started/",
    "/@v2.38/a%5Cb/",
    "/@v2.38/x%2e%2e/get-started/",
    "/@release/2.38/a%2Fb/",
  ]) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, "2.37 not found", path);
  }
});

test("an unknown version in any form gets the mainline's not-found page", async () => {
  for (const path of [
    "/v2.99/get-started/",
    "/v2.99",
    "/@v2.99.1/get-started/",
    "/@v2.38.9/get-started/",
    "/@2.99/get-started/",
    "/@2.38.9/get-started/",
    "/@release%2F2.99/get-started/",
  ]) {
    const { response, body, calls } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    assert.equal(body, "2.37 not found", path);
    assert.deepEqual(calls, [`${prefix("2.37")}/beta-docs/_not-found/index.html`], path);
  }
});

test("a missing page under a canonical version gets that version's own not-found page", async () => {
  const { response, body } = await fetchPath("/v2.38/no-such-page/");
  assert.equal(response.status, 404);
  assert.equal(body, "2.38 not found");
});

test("encoded tricks in the version segment never read outside a version's own objects", async () => {
  for (const path of [
    "/v2.38%2F../get-started/",
    "/%2E%2E/get-started/",
    "/v2.38/%2E%2E/%2E%2E/get-started/",
    "/@v2.38.1%00/get-started/",
    "/@release%2F..%2F2.38/get-started/",
    "/@v2.38.1%2F..%2F..%2F2.38/get-started/",
    "/v2%2E38/get-started/",
    "/%402%2E38/get-started/",
    "/@v2%2E38.1/get-started/",
    "/%40main/get-started/",
    "/%762.38/get-started/",
    "/v%32.38/get-started/",
    "/%40v2.38.1/get-started/",
  ]) {
    const { response, calls } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    // Only a not-found page is read; no request path reaches the store.
    for (const key of calls) assert.match(key, /\/beta-docs\/_not-found\/index\.html$/, path);
  }
  const protocolRelative = await fetchPath("/v2.38//evil.example/x");
  assert.equal(protocolRelative.response.status, 404);
});

// Every entry republished: objects under each version's canonical segment,
// with a republished tag's old `@<id>` objects still in its prefix.
const withLayout = (pick: (key: string) => boolean) =>
  parseManifestItems(
    Object.fromEntries(
      Object.entries(items).map(([key, value]) => [
        key,
        pick(key) && typeof value === "object" && value !== null
          ? { ...value, layout: CANONICAL_LAYOUT }
          : value,
      ]),
    ),
  );
const migrated = withLayout(() => true);
const migratedPages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/get-started/index.html`]: "2.37 get-started",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.38")}/beta-docs/v2.38/get-started/index.html`]: "2.38 get-started",
  [`${prefix("2.38.1")}/beta-docs/@v2.38.1/get-started/index.html`]: "2.38.1 get-started",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/get-started/index.html`]: "2.38.1 stale",
  [`${prefix("main")}/beta-docs/@main/get-started/index.html`]: "main get-started",
};

test("once every entry is republished, the canonical forms read the canonical objects", async () => {
  const cases: Array<[string, string]> = [
    ["/get-started/", "2.37 get-started"],
    ["/v2.37/get-started/", "2.37 get-started"],
    ["/v2.38/get-started/", "2.38 get-started"],
    ["/@v2.38.1/get-started/", "2.38.1 get-started"],
    ["/@main/get-started/", "main get-started"],
  ];
  for (const [path, expected] of cases) {
    const { response, body } = await fetchPath(path, migrated, migratedPages);
    assert.equal(response.status, 200, path);
    assert.equal(body, expected, path);
  }
});

test("once every entry is republished, the old beta forms get the not-found page, not a redirect", async () => {
  for (const path of ["/@2.38/get-started/", "/@2.38.1/get-started/", "/@2.37/get-started/"]) {
    const { response, body, calls } = await fetchPath(path, migrated, migratedPages);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, "2.37 not found", path);
    assert.ok(!calls.some((call) => call.includes("/@2.38")), `${path} read ${calls.join(", ")}`);
  }
});

test("while one entry is still legacy, the old forms serve from each entry's own layout", async () => {
  const mixed = withLayout((key) => key !== lineKey("2.38"));
  const store = { ...pages, ...migratedPages };
  const cases: Array<[string, string]> = [
    ["/@2.38/get-started/", "2.38 get-started"],
    ["/v2.38/get-started/", "2.38 get-started"],
    ["/@2.38.1/get-started/", "2.38.1 get-started"],
    ["/@v2.38.1/get-started/", "2.38.1 get-started"],
  ];
  for (const [path, expected] of cases) {
    const { response, body } = await fetchPath(path, mixed, store);
    assert.equal(response.status, 200, path);
    assert.equal(body, expected, path);
  }
});
