import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
// Next 16.3.4's next/experimental/testing/server does not export
// `unstable_doesProxyMatch`; the matcher-matching helper it actually exports
// is `unstable_doesMiddlewareMatch`, observed from the package's own .d.ts.
import { getRewrittenUrl, isRewrite, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { setManifestReaderForTests } from "./lib/manifest.js";
import { config, proxy } from "./proxy.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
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
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:16:00Z",
  },
  mainline: "2.37",
});
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };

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
    const response = await proxy(new NextRequest("https://docs.example/@2.36/admin/"));
    assert.equal(isRewrite(response), true);
    assert.equal(getRewrittenUrl(response), `${DEPLOYMENT}/@2.36/admin/`);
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
