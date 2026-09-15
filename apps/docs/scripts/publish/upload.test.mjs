import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertArchivePrefix, uploadDir, uploadOptionsFor } from "./upload.mjs";

const sha = "5627dae63cb058e4c0b4f3eb2019437ad3c268ce";

test("assertArchivePrefix accepts the prefixes a publish can own", () => {
  for (const prefix of [`versions/2.36/${sha}`, `versions/2.36.4/${sha}`, `versions/main/${sha}`]) {
    assert.equal(assertArchivePrefix(prefix), prefix);
  }
});

test("assertArchivePrefix rejects anything that could read or write outside its prefix", () => {
  for (const prefix of [
    `versions/2.36/../../${sha}`,
    `versions/../2.36/${sha}`,
    `/versions/2.36/${sha}`,
    `versions/2.36/${sha.toUpperCase()}`,
    "versions/2.36/5627dae",
    `versions/evil/${sha}`,
    `versions/2.36/${sha}/`,
    "versions/2.36",
    "",
    undefined,
  ]) {
    assert.throws(() => assertArchivePrefix(prefix), /versions\/<id>\/<sha>/, `accepted ${prefix}`);
  }
});

test("upload options come from the key, so long-lived caching follows the fingerprinted assets", () => {
  assert.deepEqual(uploadOptionsFor("beta-docs/index.html"), {
    contentType: "text/html; charset=utf-8",
    cacheControlMaxAge: 60,
  });
  assert.deepEqual(uploadOptionsFor("beta-docs/_next/static/chunks/a.js"), {
    contentType: "text/javascript; charset=utf-8",
    cacheControlMaxAge: 31536000,
  });
  assert.equal(uploadOptionsFor("beta-docs/api/search").contentType, "application/json; charset=utf-8");
});

async function archiveFixture(indexFiles) {
  const dir = await mkdtemp(path.join(tmpdir(), "docs-upload-"));
  await mkdir(path.join(dir, "_next/static/chunks"), { recursive: true });
  await writeFile(path.join(dir, "index.html"), "<!doctype html>");
  await writeFile(path.join(dir, "_next/static/chunks/a.js"), "export {};");
  await writeFile(path.join(dir, "_publish.json"), JSON.stringify({ version: 1, files: indexFiles }));
  return dir;
}

const entry = (file, contentType) => ({ path: file, sha256: "a".repeat(64), bytes: 1, contentType });

test("a tampered contentType in the publish index never reaches the uploaded object", async () => {
  // _publish.json is written by the build job, which compiles untrusted
  // coder/coder content. If that job could choose the content type, it could
  // choose the response header the archive serves the object with.
  const dir = await archiveFixture([
    entry("index.html", "application/x-tampered"),
    entry("_next/static/chunks/a.js", "text/html; charset=utf-8"),
  ]);
  const puts = [];
  const blobPut = async (key, _body, options) => {
    puts.push({ key, contentType: options.contentType });
    return { url: `https://store.private.blob.vercel-storage.com/${key}` };
  };

  const prefix = `versions/2.36/${sha}`;
  const result = await uploadDir({ dir, prefix, token: "test-token", concurrency: 1, blobPut });

  assert.equal(result.count, 2);
  assert.deepEqual(puts, [
    { key: `${prefix}/_next/static/chunks/a.js`, contentType: "text/javascript; charset=utf-8" },
    { key: `${prefix}/index.html`, contentType: "text/html; charset=utf-8" },
    { key: `${prefix}/_publish.json`, contentType: "application/json; charset=utf-8" },
  ]);
});

test("uploadDir refuses a prefix it has not proven the shape of, before any upload", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const blobPut = async () => assert.fail("uploaded under an unvalidated prefix");
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/2.36/${sha}/../main/${sha}`, token: "t", blobPut }),
    /versions\/<id>\/<sha>/,
  );
});

test("a file missing from the publish index stops the upload", async () => {
  const dir = await archiveFixture([entry("index.html")]);
  const blobPut = async (key) => ({ url: `https://store.private.blob.vercel-storage.com/${key}` });
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/main/${sha}`, token: "t", concurrency: 1, blobPut }),
    /_next\/static\/chunks\/a\.js is not in _publish\.json/,
  );
});
