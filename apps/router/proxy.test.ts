// Must be the first import: it sets up a global next/server's own bootstrap
// would otherwise set up before any of its code runs. See the file for why.
import "./lib/test-setup-async-local-storage.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
// Next 16.3.4's next/experimental/testing/server does not export
// `unstable_doesProxyMatch`; the matcher-matching helper it actually exports
// is `unstable_doesMiddlewareMatch`, observed from the package's own .d.ts.
import { getRewrittenUrl, isRewrite, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { setArchiveGetForTests } from "./lib/archive.js";
import { setManifestReaderForTests } from "./lib/manifest.js";
import { config, proxy } from "./proxy.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const ARCHIVE_DEPLOYMENT =
  "https://abc123.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  [lineKey("2.36")]: {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: "0123456789abcdef0123456789abcdef01234567",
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
});
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };

function fakeArchiveGet(store: Record<string, { body: string; contentType: string; etag: string }>) {
  return async (pathname: string, options: { ifNoneMatch?: string }) => {
    const hit = store[pathname];
    if (!hit) return null;
    const blob = { contentType: hit.contentType, etag: hit.etag, size: hit.body.length };
    if (options.ifNoneMatch === hit.etag) return { statusCode: 304, stream: null, blob };
    return { statusCode: 200, stream: new Blob([hit.body]).stream(), blob };
  };
}

test("the matcher covers documents and assets but not the router's own routes", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
  assert.equal(matches("/admin/users/"), true);
  assert.equal(matches("/@2.36/admin/"), true);
  assert.equal(matches("/_next/static/chunks/app.js"), true);
  assert.equal(matches("/@2.36/_next/static/chunks/app.js"), true);
  assert.equal(matches("/versions.json"), false);
  assert.equal(matches("/favicon.ico"), false);
});

test("rewrites a versioned path to its deployment with the bypass header", async () => {
  setManifestReaderForTests(reader);
  process.env.ARCHIVE_PROTECTION_BYPASS_SECRET = "s3cret";
  try {
    const response = await proxy(new NextRequest("https://docs.example/@2.38/admin/"));
    assert.equal(isRewrite(response), true);
    assert.equal(getRewrittenUrl(response), `${DEPLOYMENT}/@2.38/admin/`);
    // Next 16.3.4 exposes request-header overrides on the response under this
    // internal `x-middleware-request-*` name, observed by running this test.
    assert.equal(response.headers.get("x-middleware-request-x-vercel-protection-bypass"), "s3cret");
  } finally {
    setManifestReaderForTests(undefined);
    // `process.env.X = undefined` coerces to the string "undefined" rather
    // than unsetting the key, so `delete` is the only correct way to clear it.
    // biome-ignore lint/performance/noDelete: process.env needs a real delete
    delete process.env.ARCHIVE_PROTECTION_BYPASS_SECRET;
  }
});

test("never rewrites a protocol-relative or backslash payload to another origin, and never leaks the bypass secret to it", async () => {
  setManifestReaderForTests(reader);
  process.env.ARCHIVE_PROTECTION_BYPASS_SECRET = "s3cret";
  const payloads = [
    "https://docs.example//evil.example/x",
    "https://docs.example///evil.example/x",
    "https://docs.example/\\evil.example/x",
    "https://docs.example//evil.example:8080/x",
    "https://docs.example/@2.37//evil.example/x",
  ];
  try {
    for (const href of payloads) {
      const response = await proxy(new NextRequest(href));
      assert.equal(isRewrite(response), false, `expected no rewrite for ${href}`);
      assert.equal(
        response.headers.has("x-middleware-request-x-vercel-protection-bypass"),
        false,
        `expected no bypass header for ${href}`,
      );
    }
  } finally {
    setManifestReaderForTests(undefined);
    // biome-ignore lint/performance/noDelete: process.env needs a real delete
    delete process.env.ARCHIVE_PROTECTION_BYPASS_SECRET;
  }
});

test("rewrites root paths to the mainline deployment and unknown ids fall through", async () => {
  setManifestReaderForTests(reader);
  try {
    const root = await proxy(new NextRequest("https://docs.example/admin/"));
    assert.equal(getRewrittenUrl(root), `${DEPLOYMENT}/admin/`);
    const unknown = await proxy(new NextRequest("https://docs.example/@9.9/admin/"));
    assert.equal(isRewrite(unknown), false);
  } finally {
    setManifestReaderForTests(undefined);
  }
});

test("without a base path, a trailing slash on /versions.json still reaches the router's own route", async () => {
  const response = await proxy(new NextRequest("https://docs.example/versions.json/"));
  assert.equal(isRewrite(response), true);
  assert.equal(getRewrittenUrl(response), "https://docs.example/versions.json");
});

test("serves a version whose deployment is a Blob archive prefix directly, while a Vercel-deployment version still rewrites", async () => {
  setManifestReaderForTests(reader);
  const key = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/@2.36/admin/index.html";
  setArchiveGetForTests(
    fakeArchiveGet({ [key]: { body: "<html>archived</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' } }) as never,
  );
  try {
    const archived = await proxy(new NextRequest("https://docs.example/@2.36/admin/"));
    assert.equal(archived.status, 200);
    assert.equal(archived.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(await archived.text(), "<html>archived</html>");

    const rewritten = await proxy(new NextRequest("https://docs.example/admin/"));
    assert.equal(isRewrite(rewritten), true);
    assert.equal(getRewrittenUrl(rewritten), `${DEPLOYMENT}/admin/`);
  } finally {
    setArchiveGetForTests(undefined);
    setManifestReaderForTests(undefined);
  }
});

test("an archive read failure degrades to a 503 instead of a 500, distinctly from a manifest failure", async () => {
  setManifestReaderForTests(reader);
  setArchiveGetForTests((async () => {
    throw new Error("store down");
  }) as never);
  try {
    const response = await proxy(new NextRequest("https://docs.example/@2.36/admin/"));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(await response.text(), "Documentation is temporarily unavailable.");
  } finally {
    setArchiveGetForTests(undefined);
    setManifestReaderForTests(undefined);
  }
});

test("a manifest read failure degrades to a 503 instead of a 500 across the whole site", async () => {
  setManifestReaderForTests({
    read: async () => {
      throw new Error("store down");
    },
  });
  try {
    const response = await proxy(new NextRequest("https://docs.example/admin/"));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(await response.text(), "Documentation is temporarily unavailable.");
  } finally {
    setManifestReaderForTests(undefined);
  }
});
