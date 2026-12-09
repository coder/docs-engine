import assert from "node:assert/strict";
import { test } from "node:test";
import { CANONICAL_LAYOUT, DEV_KEY, lineKey, parseManifestItems } from "@coder/docs-manifest";
import type { Getter } from "./archive.js";
import { createPageLookup } from "./feedback-page.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const entry = (id: string, extra: object) => ({
  sha: SHA,
  publishedAt: "2026-10-26T10:00:00Z",
  layout: CANONICAL_LAYOUT,
  id,
  deployment: `${STORE}/versions/${id}/${SHA}`,
  ...extra,
});
const manifest = parseManifestItems({
  [lineKey("2.37")]: entry("2.37", { label: "v2.37", ref: "release/2.37" }),
  [lineKey("2.36")]: entry("2.36", { label: "v2.36", ref: "release/2.36" }),
  [DEV_KEY]: entry("main", { ref: "main" }),
  mainline: "2.37",
});

type Stored = { contentType: string };
const html: Stored = { contentType: "text/html; charset=utf-8" };

function setup(
  store: Record<string, Stored>,
  failure?: Error,
  listed?: ReadonlySet<string> | null,
) {
  const calls: string[] = [];
  const get: Getter = async (key) => {
    calls.push(key);
    if (failure) throw failure;
    const hit = store[key];
    if (!hit) return null;
    return {
      statusCode: 200,
      stream: new Blob(["x"]).stream(),
      headers: new Headers(),
      blob: {
        url: `https://abc123.private.blob.vercel-storage.com/${key}`,
        downloadUrl: `https://abc123.private.blob.vercel-storage.com/${key}`,
        pathname: key,
        contentType: hit.contentType,
        contentDisposition: "inline",
        cacheControl: "",
        uploadedAt: new Date(0),
        etag: '"e"',
        size: 1,
      },
    };
  };
  const lookup = createPageLookup({
    get: () => get,
    basePath: "/docs",
    ...(listed === undefined ? {} : { objectIndex: async () => listed }),
  });
  return { lookup, calls };
}

const ask = (
  lookup: ReturnType<typeof setup>["lookup"],
  version: string,
  path: string,
  signal = new AbortController().signal,
) => lookup({ manifest, version, path, signal });

test("the mainline's page is read at the key the router maps a page request to", async () => {
  const key = `versions/2.37/${SHA}/docs/admin/users/index.html`;
  const { lookup, calls } = setup({ [key]: html });
  assert.equal(await ask(lookup, "2.37", "/admin/users/"), true);
  assert.deepEqual(calls, [key]);
});

test("another line's page is read under its own prefix and version segment", async () => {
  const key = `versions/2.36/${SHA}/docs/v2.36/admin/users/index.html`;
  const { lookup, calls } = setup({ [key]: html });
  assert.equal(await ask(lookup, "2.36", "/admin/users/"), true);
  assert.deepEqual(calls, [key]);
});

test("the dev version resolves through its own prefix", async () => {
  const key = `versions/main/${SHA}/docs/@main/admin/users/index.html`;
  const { lookup } = setup({ [key]: html });
  assert.equal(await ask(lookup, "main", "/admin/users/"), true);
});

test("the root page maps to index.html", async () => {
  const key = `versions/2.37/${SHA}/docs/index.html`;
  const { lookup } = setup({ [key]: html });
  assert.equal(await ask(lookup, "2.37", "/"), true);
});

test("a path the archive does not hold is not a page", async () => {
  const { lookup, calls } = setup({});
  assert.equal(await ask(lookup, "2.37", "/made/up/"), false);
  assert.equal(calls.length, 1);
});

test("an object that is not HTML at a page key is not a page", async () => {
  const key = `versions/2.37/${SHA}/docs/logo/index.html`;
  const { lookup } = setup({ [key]: { contentType: "image/png" } });
  assert.equal(await ask(lookup, "2.37", "/logo/"), false);
});

test("build output and the not-found page are not pages, and cost no store read", async () => {
  const { lookup, calls } = setup({
    [`versions/2.37/${SHA}/docs/_next/static/index.html`]: html,
    [`versions/2.37/${SHA}/docs/_not-found/index.html`]: html,
  });
  assert.equal(await ask(lookup, "2.37", "/_next/static/"), false);
  assert.equal(await ask(lookup, "2.37", "/_not-found/"), false);
  assert.equal(calls.length, 0);
});

test("a dot-segment path is not a page, and costs no store read", async () => {
  const { lookup, calls } = setup({});
  assert.equal(await ask(lookup, "2.37", "/.env/"), false);
  assert.equal(calls.length, 0);
});

test("a version the manifest does not name is not a page", async () => {
  const { lookup, calls } = setup({});
  assert.equal(await ask(lookup, "9.99", "/admin/"), false);
  assert.equal(calls.length, 0);
});

test("a store failure rejects, so the caller cannot take it for a miss or a hit", async () => {
  const { lookup } = setup({}, new Error("Failed to fetch blob: 500"));
  await assert.rejects(() => ask(lookup, "2.37", "/admin/users/"));
});

test("a path without a trailing slash is never a page, whatever the store holds", async () => {
  const prefix = `versions/2.37/${SHA}/docs`;
  const { lookup, calls } = setup({
    [`${prefix}/404.html`]: html,
    [`${prefix}/logo.png`]: { contentType: "image/png" },
    [`${prefix}/admin/users/index.html`]: html,
  });
  assert.equal(await ask(lookup, "2.37", "/404.html"), false);
  assert.equal(await ask(lookup, "2.37", "/logo.png"), false);
  assert.equal(await ask(lookup, "2.37", "/admin/users"), false);
  assert.equal(calls.length, 0);
});

test("the export's 404 page is not a page", async () => {
  const prefix = `versions/2.37/${SHA}/docs`;
  const { lookup, calls } = setup({ [`${prefix}/404/index.html`]: html });
  assert.equal(await ask(lookup, "2.37", "/404/"), false);
  assert.equal(calls.length, 0);
});

test("a key the version's index does not list costs no store read", async () => {
  const key = `versions/2.37/${SHA}/docs/made/up/index.html`;
  const { lookup, calls } = setup(
    { [key]: html },
    undefined,
    new Set(["docs/admin/users/index.html"]),
  );
  assert.equal(await ask(lookup, "2.37", "/made/up/"), false);
  assert.equal(calls.length, 0);
});

test("a listed key is read once", async () => {
  const key = `versions/2.37/${SHA}/docs/admin/users/index.html`;
  const { lookup, calls } = setup(
    { [key]: html },
    undefined,
    new Set(["docs/admin/users/index.html"]),
  );
  assert.equal(await ask(lookup, "2.37", "/admin/users/"), true);
  assert.deepEqual(calls, [key]);
});

test("a listed key's store failure still rejects", async () => {
  const { lookup } = setup(
    {},
    new Error("Failed to fetch blob: 403"),
    new Set(["docs/admin/users/index.html"]),
  );
  await assert.rejects(() => ask(lookup, "2.37", "/admin/users/"));
});

test("a path in version position is not a page, though the mainline's export holds copies of itself under its segments", async () => {
  const prefix = `versions/2.37/${SHA}/docs`;
  const { lookup, calls } = setup({
    [`${prefix}/v2.37/admin/users/index.html`]: html,
    [`${prefix}/v2.36/admin/users/index.html`]: html,
    [`${prefix}/@main/admin/users/index.html`]: html,
  });
  assert.equal(await ask(lookup, "2.37", "/v2.37/admin/users/"), false);
  assert.equal(await ask(lookup, "2.37", "/v2.36/admin/users/"), false);
  assert.equal(await ask(lookup, "2.37", "/@main/admin/users/"), false);
  assert.equal(calls.length, 0);
});
