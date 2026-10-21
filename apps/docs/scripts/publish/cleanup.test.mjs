import assert from "node:assert/strict";
import { test } from "node:test";
import { BlobServiceRateLimited } from "@vercel/blob";
import {
  keepReason,
  lastActivity,
  planCleanup,
  referencedPrefixes,
  runCleanup,
} from "./cleanup.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-09-20T00:00:00Z");
const store = "https://abc123.private.blob.vercel-storage.com";

test("referenced prefixes come from every item's deployment", () => {
  const refs = referencedPrefixes({
    "line_2-36": {
      id: "2.36",
      label: "v2.36",
      ref: "release/2.36",
      sha: "a".repeat(40),
      deployment: `${store}/versions/2.36/${"a".repeat(40)}`,
      publishedAt: "2026-09-01T00:00:00Z",
    },
    "tag_2-36-4": {
      id: "2.36.4",
      line: "2.36",
      ref: "v2.36.4",
      sha: "b".repeat(40),
      deployment: `${store}/versions/2.36.4/${"b".repeat(40)}`,
      publishedAt: "2026-09-01T00:00:00Z",
    },
    mainline: "2.36",
  });
  assert.deepEqual([...refs].toSorted(), [
    `versions/2.36.4/${"b".repeat(40)}`,
    `versions/2.36/${"a".repeat(40)}`,
  ]);
});

test("only unreferenced prefixes older than the grace period are deleted", () => {
  const referenced = new Set([`versions/2.36/${"a".repeat(40)}`]);
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 30 * day) },
    { prefix: `versions/2.36/${"c".repeat(40)}`, uploadedAt: new Date(now.getTime() - 8 * day) },
    { prefix: `versions/2.36/${"d".repeat(40)}`, uploadedAt: new Date(now.getTime() - 2 * day) },
    {
      prefix: `versions/2.36.4/${"b".repeat(40)}`,
      uploadedAt: new Date(now.getTime() - 100 * day),
    },
  ];
  assert.deepEqual(planCleanup({ prefixes, referenced, now, graceMs: 7 * day }), [
    `versions/2.36/${"c".repeat(40)}`,
  ]);
});

test("a tag prefix is never deleted even when unreferenced", () => {
  const referenced = new Set([`versions/2.36/${"a".repeat(40)}`]);
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
    {
      prefix: `versions/2.36.4/${"b".repeat(40)}`,
      uploadedAt: new Date(now.getTime() - 100 * day),
    },
  ];
  assert.deepEqual(planCleanup({ prefixes, referenced, now, graceMs: 0 }), []);
});

test("a manifest that references nothing does not authorize deleting everything", () => {
  // planCleanup deletes what the manifest does NOT mention, so an empty
  // reference set is indistinguishable from "the manifest could not be read"
  // and would sweep every live line and dev prefix.
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
    { prefix: `versions/main/${"c".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
  ];
  assert.throws(
    () => planCleanup({ prefixes, referenced: new Set(), now, graceMs: 0 }),
    /refusing to treat every prefix as an orphan/,
  );
  // Nothing in the store is the one case where no references is fine.
  assert.deepEqual(planCleanup({ prefixes: [], referenced: new Set(), now, graceMs: 0 }), []);
});

test("a listing entry that is not shaped like an archive prefix is left alone", () => {
  const referenced = new Set([`versions/2.36/${"a".repeat(40)}`]);
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
    { prefix: "versions/2.36/not-a-sha", uploadedAt: new Date(now.getTime() - 100 * day) },
    { prefix: "scratch/leftovers", uploadedAt: new Date(now.getTime() - 100 * day) },
    { prefix: `versions/2.36/${"C".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
  ];
  // An unrecognized key is a reason to look, not a reason to delete.
  assert.deepEqual(planCleanup({ prefixes, referenced, now, graceMs: 0 }), []);
});

test("the trailing slash that would make a live version read as an orphan cannot be stored", () => {
  // The store listing strips a folder's trailing slash, so a deployment
  // pathname carrying one would not match the prefix it names and the live
  // version would be swept as an orphan. The manifest schema is what makes
  // that unreachable; pin it here, because cleanup's comparison depends on it.
  assert.throws(
    () =>
      referencedPrefixes({
        "line_2-36": {
          id: "2.36",
          label: "v2.36",
          ref: "release/2.36",
          sha: "a".repeat(40),
          deployment: `${store}/versions/2.36/${"a".repeat(40)}/`,
          publishedAt: "2026-09-01T00:00:00Z",
        },
        mainline: "2.36",
      }),
    /trailing slash/,
  );
});

test("a version served from a Vercel deployment has no archive prefix to protect", () => {
  // Its pathname is empty, which is not an archive prefix; recording it would
  // put "" in the referenced set and tell nothing apart.
  const refs = referencedPrefixes({
    "line_2-36": {
      id: "2.36",
      label: "v2.36",
      ref: "release/2.36",
      sha: "a".repeat(40),
      deployment: "https://coder-docs-abc123.vercel.app",
      publishedAt: "2026-09-01T00:00:00Z",
    },
    "line_2-35": {
      id: "2.35",
      label: "v2.35",
      ref: "release/2.35",
      sha: "b".repeat(40),
      deployment: `${store}/versions/2.35/${"b".repeat(40)}`,
      publishedAt: "2026-09-01T00:00:00Z",
    },
    mainline: "2.36",
  });
  assert.deepEqual([...refs], [`versions/2.35/${"b".repeat(40)}`]);
});

// A fake store: `blobs` maps a full key to its upload time, and `onList` sees every list call.
function fakeStore(blobs, onList = () => {}) {
  const listPage = async (options) => {
    onList(options);
    const keys = Object.keys(blobs).filter((key) => key.startsWith(options.prefix));
    if (options.mode === "folded") {
      const folders = new Set(
        keys.map((key) => `${options.prefix}${key.slice(options.prefix.length).split("/")[0]}/`),
      );
      return { blobs: [], folders: [...folders], hasMore: false };
    }
    return {
      blobs: keys.map((pathname) => ({
        pathname,
        url: `${store}/${pathname}`,
        uploadedAt: blobs[pathname],
      })),
      hasMore: false,
    };
  };
  return { blobs, listPage };
}

const orphan = `versions/2.36/${"c".repeat(40)}`;
const live = `versions/2.36/${"a".repeat(40)}`;
const items = {
  "line_2-36": {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: "a".repeat(40),
    deployment: `${store}/${live}`,
    publishedAt: "2026-09-01T00:00:00Z",
  },
  mainline: "2.36",
};
const old = new Date(now.getTime() - 30 * day);

function archive(extra = {}) {
  return {
    [`${live}/_publish.json`]: old,
    [`${live}/index.html`]: old,
    [`${orphan}/_publish.json`]: old,
    [`${orphan}/_uploading.json`]: old,
    [`${orphan}/index.html`]: old,
    ...extra,
  };
}

async function cleanup(fake, options = {}) {
  const deleted = [];
  const lines = [];
  await runCleanup({
    items,
    listPage: fake.listPage,
    delPage: async (urls) => {
      deleted.push(...urls);
    },
    now: () => now,
    graceMs: 7 * day,
    log: (line) => lines.push(line),
    ...options,
    ...(options.delPage ? { delPage: (urls) => options.delPage(urls, deleted) } : {}),
  });
  return { deleted, lines };
}

test("a prefix's last activity is the newer of its index and its upload marker", async () => {
  const recent = new Date(now.getTime() - 1 * day);
  const { listPage: idle } = fakeStore({ [`${orphan}/_publish.json`]: old });
  assert.deepEqual(await lastActivity(orphan, idle), old);
  const { listPage: busy } = fakeStore({
    [`${orphan}/_publish.json`]: old,
    [`${orphan}/_uploading.json`]: recent,
  });
  assert.deepEqual(await lastActivity(orphan, busy), recent);
  assert.equal(await lastActivity(orphan, fakeStore({}).listPage), undefined);
});

test("an idle unreferenced prefix past the grace period is deleted, every object of it", async () => {
  const { deleted } = await cleanup(fakeStore(archive()));
  assert.deepEqual(deleted.toSorted(), [
    `${store}/${orphan}/_publish.json`,
    `${store}/${orphan}/_uploading.json`,
    `${store}/${orphan}/index.html`,
  ]);
});

test("a dry run deletes nothing", async () => {
  const { deleted, lines } = await cleanup(fakeStore(archive()), { dryRun: true });
  assert.deepEqual(deleted, []);
  assert.ok(lines.includes(`would delete ${orphan} (3 objects)`));
});

test("a prefix whose upload marker is already fresh at listing time is never deleted", async () => {
  const fake = fakeStore(
    archive({ [`${orphan}/_uploading.json`]: new Date(now.getTime() - 1000) }),
  );
  const { deleted, lines } = await cleanup(fake);
  assert.deepEqual(deleted, []);
  assert.ok(lines.some((l) => l.startsWith(`cleanup: ${orphan} saw upload activity at `)));
});

test("a re-upload that starts while cleanup lists the prefix's objects keeps the prefix", async () => {
  // The marker turns fresh during the object listing, after the listing that chose the prefix.
  const fake = fakeStore(archive(), ({ prefix }) => {
    if (prefix === `${orphan}/`)
      fake.blobs[`${orphan}/_uploading.json`] = new Date(now.getTime() - 1000);
  });
  const { deleted } = await cleanup(fake);
  assert.deepEqual(deleted, []);
});

test("a delete retried after a 429 re-checks the prefix first", async () => {
  const fake = fakeStore(archive());
  let attempts = 0;
  const { deleted } = await cleanup(fake, {
    retry: { sleep: async () => {}, onRetry: () => {}, jitter: () => 0 },
    delPage: async (urls, sink) => {
      attempts++;
      if (attempts === 1) {
        fake.blobs[`${orphan}/_uploading.json`] = new Date(now.getTime() - 1000);
        throw new BlobServiceRateLimited(1);
      }
      sink.push(...urls);
    },
  });
  assert.equal(attempts, 1);
  assert.deepEqual(deleted, []);
});

test("a prefix whose index disappears before its delete is kept, and the log says why", async () => {
  const fake = fakeStore(archive(), ({ prefix }) => {
    if (prefix === `${orphan}/`) delete fake.blobs[`${orphan}/_publish.json`];
  });
  const { deleted, lines } = await cleanup(fake);
  assert.deepEqual(deleted, []);
  assert.ok(lines.includes(`cleanup: ${orphan} its _publish.json is gone; skipping`));
});

test("keepReason allows an idle prefix and names what keeps a busy one", async () => {
  const graceMs = 7 * day;
  const { listPage: idle } = fakeStore({ [`${orphan}/_publish.json`]: old });
  assert.equal(await keepReason({ prefix: orphan, listPage: idle, now, graceMs }), undefined);
  const recent = new Date(now.getTime() - 1000);
  const { listPage: busy } = fakeStore({
    [`${orphan}/_publish.json`]: old,
    [`${orphan}/_uploading.json`]: recent,
  });
  assert.equal(
    await keepReason({ prefix: orphan, listPage: busy, now, graceMs }),
    `saw upload activity at ${recent.toISOString()}`,
  );
});
