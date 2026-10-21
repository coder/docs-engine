import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ReleaseSchedule } from "@coder/docs-config";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
import { createArchiveHandler } from "./archive-handler.js";
import { serveArchive } from "./archive.js";
import { createReleasesHandler } from "./releases-handler.js";
import config from "../next.config.js";

const PREFIX = `versions/2.37/${"a".repeat(40)}`;
const DEPLOYMENT = `https://abc123.private.blob.vercel-storage.com/${PREFIX}`;
const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "a".repeat(40),
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  mainline: "2.37",
});
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };

type Getter = (key: string) => Promise<unknown>;
const object = (body: string, contentType = "text/html; charset=utf-8") => ({
  statusCode: 200,
  stream: new Blob([body]).stream(),
  blob: { contentType, etag: '"e"', size: body.length },
});

function archiveOf(objects: Record<string, string>, calls: string[] = []): Getter {
  return async (key) => {
    calls.push(key);
    const body = objects[key];
    return body === undefined ? null : object(body);
  };
}

test("the publisher's and build's root objects are never served, even with no base path", async () => {
  const calls: string[] = [];
  const get = archiveOf(
    {
      [`${PREFIX}/_publish.json`]: "{}",
      [`${PREFIX}/_objects.json`]: "{}",
      [`${PREFIX}/_redirects.json`]: "[]",
      [`${PREFIX}/_next/static/a.js`]: "export {};",
    },
    calls,
  );
  for (const name of ["_publish.json", "_objects.json", "_redirects.json"]) {
    const response = await serveArchive(
      { deployment: DEPLOYMENT, path: `/${name}`, versionId: "2.37" },
      new Request(`https://docs.example/${name}`),
      { get: get as never },
    );
    assert.equal(response, null, name);
  }
  assert.deepEqual(calls, []);
  const asset = await serveArchive(
    { deployment: DEPLOYMENT, path: "/_next/static/a.js", versionId: "2.37" },
    new Request("https://docs.example/_next/static/a.js"),
    { get: get as never },
  );
  assert.equal(asset?.status, 200);
});

function handlerWith(get: Getter) {
  return createArchiveHandler({ getReader: () => reader, get: () => get as never });
}

test("a path the store refuses with a client error is a 404, not a 503 with a logged error", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const get: Getter = async (key) => {
      if (key.includes("bad"))
        throw new Error("Vercel Blob: Failed to fetch blob: 400 Bad Request");
      return null;
    };
    const response = await handlerWith(get)(new Request("https://docs.example/bad"));
    assert.equal(response.status, 404);
    assert.equal(error.mock.callCount(), 0);
  } finally {
    error.mock.restore();
  }
});

test("a store refusal that is about the router, not the path, stays a 503", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    for (const status of ["401 Unauthorized", "403 Forbidden", "429 Too Many Requests"]) {
      const get: Getter = async () => {
        throw new Error(`Vercel Blob: Failed to fetch blob: ${status}`);
      };
      const response = await handlerWith(get)(new Request("https://docs.example/admin"));
      assert.equal(response.status, 503, status);
    }
  } finally {
    error.mock.restore();
  }
});

const schedule = (releasedAt: string): ReleaseSchedule => ({
  schemaVersion: 1,
  generatedAt: "2026-09-30T12:00:00.000Z",
  rows: [
    {
      minor: "2.36",
      status: "stable",
      esr: false,
      releasedAt,
      firstTag: "v2.36.0",
      latestTag: "v2.36.6",
    },
  ],
});

test("a release schedule that fails validation is never served", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const handler = createReleasesHandler({ load: async () => schedule("not a date") });
    const response = await handler();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    error.mock.restore();
  }
});

test("the image optimizer is off on a router that serves no images of its own", () => {
  assert.equal(config.images?.unoptimized, true);
});
