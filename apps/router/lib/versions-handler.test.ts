import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
import { createVersionsHandler } from "./versions-handler.js";

const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: "https://coder-docs-versions-abc123-codercom.vercel.app",
    publishedAt: "2026-09-04T10:15:00Z",
  },
  mainline: "2.37",
});
const reader: ManifestReader = {
  read: async () => ({ manifest, fetchedAt: Date.parse("2026-09-05T12:00:00Z") }),
};
const handler = createVersionsHandler(() => reader);

test("serves the document with the required headers", async () => {
  const response = await handler(new Request("https://docs.example/versions.json"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "public, max-age=60");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{32}"$/);
  const body = await response.json();
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.generatedAt, "2026-09-05T12:00:00.000Z");
  assert.equal(JSON.stringify(body).includes("vercel.app"), false);
});

test("the ETag is stable across requests for the same snapshot and honours If-None-Match", async () => {
  const first = await handler(new Request("https://docs.example/versions.json"));
  const etag = first.headers.get("etag") ?? "";
  const second = await handler(new Request("https://docs.example/versions.json"));
  assert.equal(second.headers.get("etag"), etag);
  const conditional = await handler(
    new Request("https://docs.example/versions.json", { headers: { "if-none-match": etag } }),
  );
  assert.equal(conditional.status, 304);
  assert.equal(conditional.headers.get("etag"), etag);
  assert.equal(conditional.headers.get("cache-control"), "public, max-age=60");
});

test("a reader failure before any snapshot yields a 503 with no cache", async () => {
  const failing = createVersionsHandler(() => ({
    read: async () => {
      throw new Error("store down");
    },
  }));
  const response = await failing(new Request("https://docs.example/versions.json"));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
});

test("If-None-Match matching tolerates a weak validator, a list, and the wildcard (RFC 9110)", async () => {
  const first = await handler(new Request("https://docs.example/versions.json"));
  const etag = first.headers.get("etag") ?? "";

  const weak = await handler(
    new Request("https://docs.example/versions.json", {
      headers: { "if-none-match": `W/${etag}` },
    }),
  );
  assert.equal(weak.status, 304);

  const list = await handler(
    new Request("https://docs.example/versions.json", {
      headers: { "if-none-match": `"a", ${etag}` },
    }),
  );
  assert.equal(list.status, 304);

  const wildcard = await handler(
    new Request("https://docs.example/versions.json", { headers: { "if-none-match": "*" } }),
  );
  assert.equal(wildcard.status, 304);
});

test("the served document carries the banner field", async () => {
  const withBanner = parseManifestItems({
    banner: {
      enabled: false,
      legacyBase: "https://coder.com/docs",
      betaBase: "https://coder.com/beta-docs",
    },
  });
  const bannerReader: ManifestReader = {
    read: async () => ({ manifest: withBanner, fetchedAt: Date.parse("2026-09-05T12:00:00Z") }),
  };
  const response = await createVersionsHandler(() => bannerReader)(
    new Request("https://docs.example/versions.json"),
  );
  const body = await response.json();
  assert.deepEqual(body.banner, {
    enabled: false,
    legacyBase: "https://coder.com/docs",
    betaBase: "https://coder.com/beta-docs",
    message: null,
  });
});

test("a malformed banner item serves the document with banner null, not a 503", async () => {
  // An operator typing `"enabled": "false"` into the Global Config dashboard
  // must cost the banner, not every documentation path on every cold isolate.
  const malformed = parseManifestItems({ banner: { enabled: "false" } });
  const bannerReader: ManifestReader = {
    read: async () => ({ manifest: malformed, fetchedAt: Date.parse("2026-09-05T12:00:00Z") }),
  };
  const response = await createVersionsHandler(() => bannerReader)(
    new Request("https://docs.example/versions.json"),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).banner, null);
});
