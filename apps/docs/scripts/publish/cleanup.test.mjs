import assert from "node:assert/strict";
import { test } from "node:test";
import { lastActivity, planCleanup, referencedPrefixes, stillDeletable } from "./cleanup.mjs";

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

// A fake store listing: `blobs` maps a full key to its upload time.
function fakeListing(blobs) {
  return async ({ prefix }) => ({
    blobs: Object.entries(blobs)
      .filter(([key]) => key.startsWith(prefix))
      .map(([pathname, uploadedAt]) => ({ pathname, uploadedAt })),
  });
}

const orphan = `versions/2.36/${"c".repeat(40)}`;

test("a prefix's last activity is the newer of its index and its upload marker", async () => {
  const old = new Date(now.getTime() - 30 * day);
  const recent = new Date(now.getTime() - 1 * day);
  assert.deepEqual(
    await lastActivity(orphan, fakeListing({ [`${orphan}/_publish.json`]: old })),
    old,
  );
  assert.deepEqual(
    await lastActivity(
      orphan,
      fakeListing({ [`${orphan}/_publish.json`]: old, [`${orphan}/_uploading.json`]: recent }),
    ),
    recent,
  );
  assert.equal(await lastActivity(orphan, fakeListing({})), undefined);
});

test("an in-place re-upload that started after the age check keeps its prefix from being deleted", async () => {
  // The index is old because the re-upload has not reached its last put yet;
  // only the marker written when the upload started says it is in flight.
  const old = new Date(now.getTime() - 30 * day);
  const idle = fakeListing({ [`${orphan}/_publish.json`]: old });
  assert.equal(
    await stillDeletable({ prefix: orphan, listPage: idle, now, graceMs: 7 * day }),
    true,
  );
  const uploading = fakeListing({
    [`${orphan}/_publish.json`]: old,
    [`${orphan}/_uploading.json`]: new Date(now.getTime() - 1000),
  });
  assert.equal(
    await stillDeletable({ prefix: orphan, listPage: uploading, now, graceMs: 7 * day }),
    false,
  );
});

test("a prefix whose index has gone missing is not deleted", async () => {
  const listPage = fakeListing({});
  assert.equal(await stillDeletable({ prefix: orphan, listPage, now, graceMs: 0 }), false);
});
