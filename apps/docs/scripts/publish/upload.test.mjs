import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MAX_VERSION_REDIRECTS_BYTES } from "@coder/docs-manifest";
import { BlobServiceRateLimited } from "@vercel/blob";
import {
  DEFAULT_UPLOAD_CONCURRENCY,
  SHED_FLOOR,
  assertArchivePrefix,
  liveArchivePrefix,
  uploadConcurrency,
  uploadDir,
  uploadOptionsFor,
} from "./upload.mjs";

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

test("upload options come from the key, and every archive object is immutable for a year", () => {
  // Pages and payloads too, not only the fingerprinted assets: the prefix is
  // per commit, and the router sets the client-facing Cache-Control itself.
  assert.deepEqual(uploadOptionsFor("beta-docs/index.html"), {
    contentType: "text/html; charset=utf-8",
    cacheControlMaxAge: 31536000,
  });
  assert.deepEqual(uploadOptionsFor("beta-docs/_next/static/chunks/a.js"), {
    contentType: "text/javascript; charset=utf-8",
    cacheControlMaxAge: 31536000,
  });
  assert.equal(
    uploadOptionsFor("beta-docs/api/search").contentType,
    "application/json; charset=utf-8",
  );
});

async function archiveFixture(indexFiles) {
  const dir = await mkdtemp(path.join(tmpdir(), "docs-upload-"));
  await mkdir(path.join(dir, "_next/static/chunks"), { recursive: true });
  await writeFile(path.join(dir, "index.html"), "<!doctype html>");
  await writeFile(path.join(dir, "_next/static/chunks/a.js"), "export {};");
  await writeFile(
    path.join(dir, "_publish.json"),
    JSON.stringify({ version: 1, files: indexFiles }),
  );
  return dir;
}

const entry = (file, contentType) => ({
  path: file,
  sha256: "a".repeat(64),
  bytes: 1,
  contentType,
});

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
    puts.push({ key, contentType: options.contentType, maxAge: options.cacheControlMaxAge });
    return { url: `https://store.private.blob.vercel-storage.com/${key}` };
  };

  const prefix = `versions/2.36/${sha}`;
  const result = await uploadDir({ dir, prefix, token: "test-token", concurrency: 1, blobPut });

  assert.equal(result.count, 2);
  // Every archive object carries the year; only the index, which the publisher
  // rewrites and reads back, keeps the short TTL.
  assert.deepEqual(puts, [
    {
      key: `${prefix}/_uploading.json`,
      contentType: "application/json; charset=utf-8",
      maxAge: 60,
    },
    {
      key: `${prefix}/_next/static/chunks/a.js`,
      contentType: "text/javascript; charset=utf-8",
      maxAge: 31536000,
    },
    { key: `${prefix}/index.html`, contentType: "text/html; charset=utf-8", maxAge: 31536000 },
    {
      key: `${prefix}/_objects.json`,
      contentType: "application/json; charset=utf-8",
      maxAge: 60,
    },
    {
      key: `${prefix}/_publish.json`,
      contentType: "application/json; charset=utf-8",
      maxAge: 60,
    },
  ]);
});

const refusingBlobPut = async () => assert.fail("uploaded under an unvalidated prefix");

test("uploadDir refuses a prefix it has not proven the shape of, before any upload", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  await assert.rejects(
    () =>
      uploadDir({
        dir,
        prefix: `versions/2.36/${sha}/../main/${sha}`,
        token: "t",
        blobPut: refusingBlobPut,
      }),
    /versions\/<id>\/<sha>/,
  );
});

const acceptingBlobPut = async (key) => ({
  url: `https://store.private.blob.vercel-storage.com/${key}`,
});

test("a file missing from the publish index stops the upload", async () => {
  const dir = await archiveFixture([entry("index.html")]);
  await assert.rejects(
    () =>
      uploadDir({
        dir,
        prefix: `versions/main/${sha}`,
        token: "t",
        concurrency: 1,
        blobPut: acceptingBlobPut,
      }),
    /_next\/static\/chunks\/a\.js is not in _publish\.json/,
  );
});

// Rate limiting. The store's limit is per store, so these fakes stand in for
// a batch of publishes: puts refused with the SDK's own error class, no
// network, no real waiting (`sleep` returns at once; `now` stands still).
const instantly = { sleep: async () => {}, now: () => 0, jitter: () => 0, onRetry: () => {} };

async function wideFixture(count) {
  const dir = await mkdtemp(path.join(tmpdir(), "docs-upload-wide-"));
  await mkdir(path.join(dir, "_next/static/chunks"), { recursive: true });
  const files = [];
  for (let i = 0; i < count; i++) {
    const file = i % 2 === 0 ? `page-${i}/index.html` : `_next/static/chunks/${i}.js`;
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), `file ${i}`);
    files.push(file);
  }
  await writeFile(
    path.join(dir, "_publish.json"),
    JSON.stringify({ version: 1, files: files.map((f) => entry(f)) }),
  );
  return { dir, files };
}

// A store that refuses the first attempt at each key in `refuse` (or every key
// when `refuse` is "all") and records every attempt. Each first attempt's
// start and end are stamped with one shared event counter, so how many were
// in flight together can be worked out afterwards for any subset of keys.
function contendedStore({ refuse, error = () => new BlobServiceRateLimited() } = {}) {
  const attempts = new Map();
  const succeeded = [];
  const spans = new Map();
  let seq = 0;
  let inFlight = 0;
  let peak = 0;
  const blobPut = async (key) => {
    const n = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, n);
    if (n === 1) spans.set(key, { start: ++seq, end: Number.POSITIVE_INFINITY });
    inFlight++;
    peak = Math.max(peak, inFlight);
    // Yield so other workers can start their puts before this one settles;
    // this is what makes concurrency observable.
    await new Promise((resolve) => setImmediate(resolve));
    inFlight--;
    if (n === 1) spans.get(key).end = ++seq;
    if (n === 1 && (refuse === "all" || refuse?.has(key))) throw error(key);
    succeeded.push(key);
    return { url: `https://store.private.blob.vercel-storage.com/${key}` };
  };
  return {
    blobPut,
    attempts,
    succeeded,
    spans,
    seq: () => seq,
    stamp: () => ++seq,
    peak: () => peak,
    inFlight: () => inFlight,
  };
}

// The most first attempts among `keys` that were in flight at the same moment.
function peakOverlap(spans, keys) {
  const events = [];
  for (const key of keys) {
    const { start, end } = spans.get(key);
    events.push([start, 1], [end, -1]);
  }
  events.sort((a, b) => a[0] - b[0]);
  let open = 0;
  let peak = 0;
  for (const [, delta] of events) {
    open += delta;
    peak = Math.max(peak, open);
  }
  return peak;
}

test("a rate-limited put is retried, logged with its key, and the file lands exactly once", async () => {
  const { dir, files } = await wideFixture(6);
  const prefix = `versions/2.36/${sha}`;
  const refused = `${prefix}/${files[2]}`;
  const store = contendedStore({
    refuse: new Set([refused]),
    error: () => new BlobServiceRateLimited(60),
  });
  const retries = [];
  const sheds = [];

  const result = await uploadDir({
    dir,
    prefix,
    token: "t",
    concurrency: 4,
    blobPut: store.blobPut,
    retry: { ...instantly, onRetry: (info) => retries.push(info) },
    onShed: (change) => sheds.push(change),
  });

  assert.equal(result.count, 6);
  assert.deepEqual(
    [...store.attempts.entries()].filter(([, n]) => n !== 1),
    [[refused, 2]],
  );
  assert.deepEqual(
    store.succeeded.toSorted(),
    [
      ...files.map((f) => `${prefix}/${f}`),
      `${prefix}/_uploading.json`,
      `${prefix}/_objects.json`,
      `${prefix}/_publish.json`,
    ].toSorted(),
  );
  assert.equal(store.succeeded.at(-1), `${prefix}/_publish.json`);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].key, refused);
  assert.equal(retries[0].attempt, 1);
  assert.equal(retries[0].retryAfterMs, 60_000);
  assert.equal(retries[0].delayMs, 60_000);
  assert.ok(retries[0].error instanceof BlobServiceRateLimited);
  assert.deepEqual(sheds, [{ from: 4, to: 2 }]);
});

test("uploadDir sheds concurrency after a 429, down to the floor, and still uploads every file exactly once", async () => {
  const { dir, files } = await wideFixture(48);
  const prefix = `versions/main/${sha}`;
  const sheds = [];
  let floorAt = Number.POSITIVE_INFINITY;
  const store = contendedStore({ refuse: "all" });
  // Reads stay in memory so no disk I/O reorders the workers, and each one
  // stamps the moment its file was claimed.
  const claimed = new Map();
  const read = async (file) => {
    claimed.set(`${prefix}/${path.relative(dir, file).split(path.sep).join("/")}`, store.stamp());
    return Buffer.from(file);
  };

  const result = await uploadDir({
    dir,
    prefix,
    token: "t",
    concurrency: 16,
    blobPut: store.blobPut,
    read,
    retry: instantly,
    onShed: (change) => {
      sheds.push(change);
      if (change.to === SHED_FLOOR) floorAt = store.seq();
    },
  });

  assert.equal(result.count, 48);
  // One halving per burst, not one per refused worker.
  assert.deepEqual(sheds, [
    { from: 16, to: 8 },
    { from: 8, to: 4 },
    { from: 4, to: SHED_FLOOR },
  ]);
  assert.ok(
    store.peak() > SHED_FLOOR,
    `the run never exceeded the floor (peak ${store.peak()}), so shedding was not exercised`,
  );
  // Once at the floor, only SHED_FLOOR workers may claim new files; a shed
  // worker still finishes the file it already holds, so only files claimed
  // after the floor count.
  const sorted = files.map((f) => `${prefix}/${f}`).toSorted();
  assert.deepEqual([...claimed.keys()].toSorted(), sorted);
  const claimedAtFloor = sorted.filter((key) => claimed.get(key) > floorAt);
  assert.ok(
    claimedAtFloor.length >= 8,
    `only ${claimedAtFloor.length} files were left for the floor to upload`,
  );
  const overlap = peakOverlap(store.spans, claimedAtFloor);
  assert.ok(
    overlap <= SHED_FLOOR,
    `${overlap} new files were in flight together after the run reached the floor`,
  );
  // Every key once, each refused key exactly twice, the index last.
  const expected = [
    ...sorted,
    `${prefix}/_uploading.json`,
    `${prefix}/_objects.json`,
    `${prefix}/_publish.json`,
  ].toSorted();
  assert.deepEqual(store.succeeded.toSorted(), expected);
  assert.ok([...store.attempts.values()].every((n) => n === 2));
  assert.equal(store.succeeded.at(-1), `${prefix}/_publish.json`);
  assert.equal(store.inFlight(), 0);
});

test("a put failure that is not a rate limit still stops the upload at once, without shedding", async () => {
  const { dir, files } = await wideFixture(4);
  const prefix = `versions/2.36/${sha}`;
  const sheds = [];
  const store = contendedStore({
    refuse: new Set([`${prefix}/${files[1]}`]),
    error: (key) => new Error(`boom on ${key}`),
  });
  await assert.rejects(
    uploadDir({
      dir,
      prefix,
      token: "t",
      concurrency: 2,
      blobPut: store.blobPut,
      retry: instantly,
      onShed: (change) => sheds.push(change),
    }),
    /boom on/,
  );
  assert.equal(store.attempts.get(`${prefix}/${files[1]}`), 1);
  assert.deepEqual(sheds, []);
});

// The workflow sets DOCS_UPLOAD_CONCURRENCY from a repository variable so a
// store's rate limits can be probed on a real publish; a bad value must fail
// loudly rather than quietly change every publish.
test("uploadConcurrency reads DOCS_UPLOAD_CONCURRENCY and defaults to 16", () => {
  assert.equal(uploadConcurrency({}), DEFAULT_UPLOAD_CONCURRENCY);
  assert.equal(uploadConcurrency({ DOCS_UPLOAD_CONCURRENCY: "" }), 16);
  assert.equal(uploadConcurrency({ DOCS_UPLOAD_CONCURRENCY: "32" }), 32);
  assert.equal(uploadConcurrency({ DOCS_UPLOAD_CONCURRENCY: "64" }), 64);
});

test("uploadConcurrency refuses anything but a whole number of at least 1", () => {
  for (const raw of ["0", "-4", "1.5", "sixteen", " 16", "0x10"]) {
    assert.throws(
      () => uploadConcurrency({ DOCS_UPLOAD_CONCURRENCY: raw }),
      /DOCS_UPLOAD_CONCURRENCY/,
      `accepted ${raw}`,
    );
  }
});

test("uploadDir runs at most `concurrency` puts at once", async () => {
  const files = Array.from({ length: 12 }, (_, i) => `p${i}.html`);
  const dir = await mkdtemp(path.join(tmpdir(), "docs-upload-"));
  for (const file of files) await writeFile(path.join(dir, file), "<!doctype html>");
  await writeFile(
    path.join(dir, "_publish.json"),
    JSON.stringify({ version: 1, files: files.map((f) => entry(f)) }),
  );
  let inFlight = 0;
  let peak = 0;
  const blobPut = async (key) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return { url: `https://store.private.blob.vercel-storage.com/${key}` };
  };

  const result = await uploadDir({
    dir,
    prefix: `versions/main/${sha}`,
    token: "t",
    concurrency: 4,
    blobPut,
  });

  assert.equal(result.count, 12);
  assert.equal(peak, 4);
});

// Reuse. The uploader records the hash of every byte it wrote in
// _objects.json; the next publish of the same version copies, server side,
// each object whose hash it recorded there instead of uploading it again.
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const previous = `versions/2.36/${"b".repeat(40)}`;

function recordingStore({ objects } = {}) {
  const puts = [];
  const copies = [];
  const gets = [];
  return {
    puts,
    copies,
    gets,
    blobPut: async (key, body, options) => {
      puts.push({ key, body: body.toString(), options });
      return { url: `https://store.private.blob.vercel-storage.com/${key}` };
    },
    blobCopy: async (from, to, options) => {
      copies.push({ from, to, options });
      return { url: `https://store.private.blob.vercel-storage.com/${to}` };
    },
    blobGet: async (key, options) => {
      gets.push({ key, options });
      if (objects === undefined) return null;
      return { stream: new Response(JSON.stringify(objects)).body };
    },
  };
}

test("the uploader records the hashes it computed itself, never the build's", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const store = recordingStore();
  const prefix = `versions/2.36/${sha}`;
  await uploadDir({ dir, prefix, token: "t", concurrency: 1, ...store });

  const keys = store.puts.map((p) => p.key);
  assert.deepEqual(keys.slice(-2), [`${prefix}/_objects.json`, `${prefix}/_publish.json`]);
  const objects = store.puts.find((p) => p.key === `${prefix}/_objects.json`);
  assert.deepEqual(JSON.parse(objects.body), {
    version: 1,
    files: {
      "_next/static/chunks/a.js": { sha256: sha256("export {};"), bytes: 10 },
      "index.html": { sha256: sha256("<!doctype html>"), bytes: 15 },
    },
  });
  assert.equal(objects.options.access, "private");
  assert.equal(objects.options.cacheControlMaxAge, 60);
  assert.equal(store.gets.length, 0);
  assert.equal(store.copies.length, 0);
});

test("with reuseFrom, an object whose recorded hash matches is copied instead of uploaded", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const store = recordingStore({
    objects: {
      version: 1,
      files: {
        "index.html": { sha256: sha256("<!doctype html>"), bytes: 15 },
        "_next/static/chunks/a.js": { sha256: sha256("changed"), bytes: 7 },
      },
    },
  });
  const prefix = `versions/2.36/${sha}`;
  const result = await uploadDir({
    dir,
    prefix,
    token: "t",
    concurrency: 1,
    reuseFrom: previous,
    ...store,
  });

  assert.deepEqual(
    store.gets.map((g) => g.key),
    [`${previous}/_objects.json`],
  );
  assert.equal(store.gets[0].options.access, "private");
  assert.deepEqual(
    store.copies.map(({ from, to }) => ({ from, to })),
    [{ from: `${previous}/index.html`, to: `${prefix}/index.html` }],
  );
  assert.deepEqual(store.copies[0].options, {
    contentType: "text/html; charset=utf-8",
    cacheControlMaxAge: 31536000,
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    token: "t",
  });
  assert.deepEqual(
    store.puts.map((p) => p.key),
    [
      `${prefix}/_uploading.json`,
      `${prefix}/_next/static/chunks/a.js`,
      `${prefix}/_objects.json`,
      `${prefix}/_publish.json`,
    ],
  );
  assert.equal(result.count, 2);
  assert.equal(result.copied, 1);
  assert.equal(result.uploadedBytes, 10);
  assert.equal(result.copiedBytes, 15);
  // A copied object is recorded too, so reuse carries forward publish after publish.
  const objects = JSON.parse(store.puts.find((p) => p.key === `${prefix}/_objects.json`).body);
  assert.deepEqual(Object.keys(objects.files).toSorted(), [
    "_next/static/chunks/a.js",
    "index.html",
  ]);
});

test("a source prefix without a readable _objects.json means a full upload, not a failure", async () => {
  for (const objects of [undefined, { version: 2, files: {} }, { version: 1 }]) {
    const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
    const store = recordingStore({ objects });
    const result = await uploadDir({
      dir,
      prefix: `versions/2.36/${sha}`,
      token: "t",
      concurrency: 1,
      reuseFrom: previous,
      onReuseSkipped: () => {},
      ...store,
    });
    assert.equal(store.copies.length, 0);
    assert.equal(result.copied, 0);
    assert.equal(store.puts.length, 5);
  }
});

test("a failed copy falls back to uploading that object", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const store = recordingStore({
    objects: {
      version: 1,
      files: { "index.html": { sha256: sha256("<!doctype html>"), bytes: 15 } },
    },
  });
  store.blobCopy = async () => {
    throw new Error("Vercel Blob: The requested blob does not exist");
  };
  const prefix = `versions/2.36/${sha}`;
  const result = await uploadDir({
    dir,
    prefix,
    token: "t",
    concurrency: 1,
    reuseFrom: previous,
    ...store,
  });
  assert.equal(result.copied, 0);
  assert.ok(store.puts.some((p) => p.key === `${prefix}/index.html`));
});

test("reuseFrom must be a well-formed prefix, and reusing a prefix onto itself is a plain upload", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const prefix = `versions/2.36/${sha}`;
  await assert.rejects(
    () => uploadDir({ dir, prefix, token: "t", reuseFrom: "versions/../x", ...recordingStore() }),
    /versions\/<id>\/<sha>/,
  );
  const store = recordingStore({ objects: { version: 1, files: {} } });
  await uploadDir({ dir, prefix, token: "t", concurrency: 1, reuseFrom: prefix, ...store });
  assert.equal(store.gets.length, 0);
});

test("liveArchivePrefix finds the prefix the manifest serves this version from", () => {
  const deployment = (id) => `https://abc.private.blob.vercel-storage.com/versions/${id}/${sha}`;
  const items = {
    "line_2-37": { deployment: deployment("2.37") },
    "tag_2-37-3": { deployment: deployment("2.37.3") },
    dev_main: { deployment: deployment("main") },
    "line_2-36": { deployment: "https://coder-docs-v2-36.vercel.app" },
  };
  assert.equal(
    liveArchivePrefix({ items, plan: { kind: "line", id: "2.37" } }),
    `versions/2.37/${sha}`,
  );
  assert.equal(
    liveArchivePrefix({ items, plan: { kind: "tag", id: "2.37.3" } }),
    `versions/2.37.3/${sha}`,
  );
  assert.equal(
    liveArchivePrefix({ items, plan: { kind: "dev", id: "main" } }),
    `versions/main/${sha}`,
  );
  assert.equal(liveArchivePrefix({ items, plan: { kind: "line", id: "2.36" } }), undefined);
  assert.equal(liveArchivePrefix({ items, plan: { kind: "line", id: "2.35" } }), undefined);
});

test("an artifact path with a newline stops the upload before any put, without echoing it", async () => {
  const hostile = "beta-docs/v2.38/\n::error title=pwned::injected\n::stop-commands::x/index.html";
  const dir = await archiveFixture([entry("index.html"), entry(hostile)]);
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/main/${sha}`, token: "t", blobPut: refusingBlobPut }),
    (error) => /unsafe path/.test(error.message) && !/[\r\n]/.test(error.message),
  );
});

test("a file on disk with an unsafe name stops the upload, named without control characters", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  await writeFile(path.join(dir, "bad\n::error::x.html"), "x");
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/main/${sha}`, token: "t", blobPut: refusingBlobPut }),
    (error) => /unsafe path/.test(error.message) && !/[\r\n]/.test(error.message),
  );
});

test("a file on disk named as a legacy workflow command is refused without printing the command", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  await writeFile(path.join(dir, "##[error title=Publish compromised]rotate the token"), "x");
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/main/${sha}`, token: "t", blobPut: refusingBlobPut }),
    (error) => /unsafe path/.test(error.message) && !/##\[|::/.test(error.message),
  );
});

test("an artifact cannot ship publisher-owned root files such as _objects.json", async () => {
  const dir = await archiveFixture([
    entry("index.html"),
    entry("_next/static/chunks/a.js"),
    entry("_objects.json"),
  ]);
  await writeFile(
    path.join(dir, "_objects.json"),
    JSON.stringify({ version: 1, files: { "index.html": { sha256: "b".repeat(64), bytes: 1 } } }),
  );
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/main/${sha}`, token: "t", blobPut: refusingBlobPut }),
    /reserved root file/,
  );
});

test("_redirects.json is the one underscore-prefixed root file an artifact may carry", async () => {
  const dir = await archiveFixture([
    entry("index.html"),
    entry("_next/static/chunks/a.js"),
    entry("_redirects.json"),
  ]);
  await writeFile(path.join(dir, "_redirects.json"), "{}");
  const result = await uploadDir({
    dir,
    prefix: `versions/main/${sha}`,
    token: "t",
    concurrency: 1,
    blobPut: acceptingBlobPut,
  });
  assert.equal(result.count, 3);
});

test("a _redirects.json over the cap fails the upload before anything is put", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_redirects.json")]);
  await writeFile(path.join(dir, "_redirects.json"), "x".repeat(MAX_VERSION_REDIRECTS_BYTES + 1));
  const store = recordingStore();
  await assert.rejects(
    () => uploadDir({ dir, prefix: `versions/2.36/${sha}`, token: "t", concurrency: 1, ...store }),
    /_redirects\.json is larger than/,
  );
  assert.equal(store.puts.length, 0);
});

test("a _redirects.json at the cap is uploaded", async () => {
  const dir = await archiveFixture([
    entry("index.html"),
    entry("_next/static/chunks/a.js"),
    entry("_redirects.json"),
  ]);
  await writeFile(path.join(dir, "_redirects.json"), "x".repeat(MAX_VERSION_REDIRECTS_BYTES));
  const store = recordingStore();
  await uploadDir({ dir, prefix: `versions/2.36/${sha}`, token: "t", concurrency: 1, ...store });
  assert.ok(store.puts.some((p) => p.key.endsWith("/_redirects.json")));
});

test("a recorded _objects.json that reports a size over the limit is not read, and reuse is skipped", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const store = recordingStore();
  let streamed = false;
  store.blobGet = async () => ({
    blob: { size: 10 * 1024 * 1024 * 1024 },
    stream: new ReadableStream(
      {
        pull(controller) {
          streamed = true;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    ),
  });
  const skipped = [];
  const result = await uploadDir({
    dir,
    prefix: `versions/2.36/${sha}`,
    token: "t",
    concurrency: 1,
    reuseFrom: previous,
    onReuseSkipped: (info) => skipped.push(info.reason),
    ...store,
  });
  assert.equal(streamed, false);
  assert.equal(result.copied, 0);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0], /larger than/);
});

test("an unparsable recorded _objects.json skips reuse without quoting its text", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const store = recordingStore();
  const body = new TextEncoder().encode('{"files": ##[error]x\n::error::y');
  store.blobGet = async () => ({
    blob: { size: body.byteLength },
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue(body);
        controller.close();
      },
    }),
  });
  const skipped = [];
  await uploadDir({
    dir,
    prefix: `versions/2.36/${sha}`,
    token: "t",
    concurrency: 1,
    reuseFrom: previous,
    onReuseSkipped: (info) => skipped.push(info.reason),
    ...store,
  });
  assert.equal(skipped.length, 1);
  assert.doesNotMatch(skipped[0], /##\[|::|[\r\n]/);
});

test("the upload marker is written before any object, so a cleanup sweep sees the prefix as in flight", async () => {
  const dir = await archiveFixture([entry("index.html"), entry("_next/static/chunks/a.js")]);
  const prefix = `versions/main/${sha}`;
  const marker = `${prefix}/_uploading.json`;
  const keys = [];
  let releaseMarker;
  const markerHeld = new Promise((resolve) => {
    releaseMarker = resolve;
  });
  const blobPut = async (key) => {
    keys.push(key);
    if (key === marker) await markerHeld;
    return { url: `https://store.private.blob.vercel-storage.com/${key}` };
  };
  const upload = uploadDir({ dir, prefix, token: "t", concurrency: 4, blobPut });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(keys, [marker]);
  releaseMarker();
  await upload;
  assert.deepEqual(keys.slice(-2), [`${prefix}/_objects.json`, `${prefix}/_publish.json`]);
});
