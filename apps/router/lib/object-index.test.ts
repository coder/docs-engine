import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { MAX_OBJECT_INDEX_BYTES } from "@coder/docs-manifest";
import type { Getter } from "./archive.js";
import {
  INDEX_ERROR_TTL_MS,
  INDEX_TOO_LARGE_TTL_MS,
  INDEX_TTL_MS,
  MAX_CACHED_INDEXES,
  createObjectIndex,
} from "./object-index.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const prefix = (id: string) => `versions/${id}/${"a".repeat(40)}`;
const deployment = (id: string) => `${STORE}/${prefix(id)}`;
const indexText = (...files: string[]) =>
  JSON.stringify({
    version: 1,
    files: Object.fromEntries(files.map((file) => [file, { sha256: "0".repeat(64), bytes: 1 }])),
  });

type Body = string | { size: number; body: string } | Error;

/** A store whose ETag is the body itself, answering 304 when a read names the current one. */
function storeGetter(objects: Record<string, Body>) {
  const calls: string[] = [];
  const bodiesSent: string[] = [];
  const get = async (pathname: string, options?: { ifNoneMatch?: string }) => {
    calls.push(pathname);
    const hit = objects[pathname];
    if (hit === undefined) return null;
    if (hit instanceof Error) throw hit;
    const body = typeof hit === "string" ? hit : hit.body;
    const size = typeof hit === "string" ? hit.length : hit.size;
    const blob = { contentType: "application/json", etag: JSON.stringify(body), size };
    if (options?.ifNoneMatch === blob.etag) return { statusCode: 304, stream: null, blob };
    bodiesSent.push(pathname);
    return { statusCode: 200, stream: new Blob([body]).stream(), blob };
  };
  return { get: get as Getter, calls, bodiesSent };
}

function indexWith(objects: Record<string, Body>, clock = { now: 0 }) {
  const getter = storeGetter(objects);
  const index = createObjectIndex({
    archive: () => ({ get: getter.get, sleep: async () => {} }),
    now: () => clock.now,
  });
  return { index, calls: getter.calls, bodiesSent: getter.bodiesSent, clock };
}

test("a version's index is its recorded keys, read once and shared by concurrent requests", async () => {
  const { index, calls } = indexWith({
    [`${prefix("2.37")}/_objects.json`]: indexText("docs/index.html", "docs/_not-found/index.html"),
  });
  const [first, second] = await Promise.all([index(deployment("2.37")), index(deployment("2.37"))]);
  assert.deepEqual([...(first ?? [])], ["docs/index.html", "docs/_not-found/index.html"]);
  assert.equal(second, first);
  assert.deepEqual(calls, [`${prefix("2.37")}/_objects.json`]);
});

test("a present index is asked about again only after INDEX_TTL_MS, and resent only once it changes", async () => {
  const objects: Record<string, Body> = {
    [`${prefix("2.37")}/_objects.json`]: indexText("docs/index.html"),
  };
  const { index, calls, bodiesSent, clock } = indexWith(objects);
  const first = await index(deployment("2.37"));
  clock.now = INDEX_TTL_MS - 1;
  await index(deployment("2.37"));
  assert.equal(calls.length, 1);
  clock.now = INDEX_TTL_MS;
  assert.equal(await index(deployment("2.37")), first, "an unchanged index keeps its keys");
  assert.equal(calls.length, 2);
  assert.equal(bodiesSent.length, 1, "the unchanged index was not sent again");
  // A republish under the version segment rewrites the index in place.
  objects[`${prefix("2.37")}/_objects.json`] = indexText(
    "docs/index.html",
    "docs/v2.37/index.html",
  );
  clock.now = 2 * INDEX_TTL_MS;
  assert.deepEqual(
    [...((await index(deployment("2.37"))) ?? [])],
    ["docs/index.html", "docs/v2.37/index.html"],
  );
  assert.equal(bodiesSent.length, 2);
});

test("a version without an index is unknown, and asked about again after INDEX_TTL_MS", async () => {
  const { index, calls, clock } = indexWith({});
  assert.equal(await index(deployment("2.30")), null);
  clock.now = INDEX_TTL_MS - 1;
  assert.equal(await index(deployment("2.30")), null);
  assert.equal(calls.length, 1);
  clock.now = INDEX_TTL_MS;
  assert.equal(await index(deployment("2.30")), null);
  assert.equal(calls.length, 2);
});

test("an invalid, wrong-version or oversized index is unknown, never an empty set", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const { index } = indexWith({
      [`${prefix("bad")}/_objects.json`]: "{",
      [`${prefix("v2")}/_objects.json`]: JSON.stringify({ version: 2, files: {} }),
      [`${prefix("list")}/_objects.json`]: JSON.stringify({ version: 1, files: ["a"] }),
      [`${prefix("big")}/_objects.json`]: { size: MAX_OBJECT_INDEX_BYTES + 1, body: "{}" },
    });
    for (const id of ["bad", "v2", "list", "big"]) {
      assert.equal(await index(deployment(id)), null, id);
    }
    assert.equal(error.mock.callCount(), 4);
  } finally {
    error.mock.restore();
  }
});

test("an oversized index is asked about again only after INDEX_TOO_LARGE_TTL_MS", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const { index, calls, clock } = indexWith({
      [`${prefix("big")}/_objects.json`]: { size: MAX_OBJECT_INDEX_BYTES + 1, body: "{}" },
    });
    await index(deployment("big"));
    clock.now = INDEX_TOO_LARGE_TTL_MS - 1;
    await index(deployment("big"));
    assert.equal(calls.length, 1);
    clock.now = INDEX_TOO_LARGE_TTL_MS;
    await index(deployment("big"));
    assert.equal(calls.length, 2);
  } finally {
    error.mock.restore();
  }
});

test("a store failure reading the index is unknown, retried after INDEX_ERROR_TTL_MS, and never rejects", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const objects: Record<string, Body> = {
      [`${prefix("2.37")}/_objects.json`]: new Error("Vercel Blob: Failed to fetch blob: 403"),
    };
    const { index, calls, clock } = indexWith(objects);
    assert.equal(await index(deployment("2.37")), null);
    clock.now = INDEX_ERROR_TTL_MS - 1;
    assert.equal(await index(deployment("2.37")), null);
    assert.equal(calls.length, 1);
    objects[`${prefix("2.37")}/_objects.json`] = indexText("docs/index.html");
    clock.now = INDEX_ERROR_TTL_MS;
    assert.deepEqual([...((await index(deployment("2.37"))) ?? [])], ["docs/index.html"]);
  } finally {
    error.mock.restore();
  }
});

test("a failed refresh keeps the last good index", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const objects: Record<string, Body> = {
      [`${prefix("2.37")}/_objects.json`]: indexText("docs/index.html"),
    };
    const { index, clock } = indexWith(objects);
    const good = await index(deployment("2.37"));
    objects[`${prefix("2.37")}/_objects.json`] = new Error(
      "Vercel Blob: Failed to fetch blob: 403",
    );
    clock.now = INDEX_TTL_MS;
    assert.equal(await index(deployment("2.37")), good);
    assert.equal(error.mock.callCount(), 1);
  } finally {
    error.mock.restore();
  }
});

test("at most MAX_CACHED_INDEXES versions are held, the least recently used dropped first", async () => {
  const ids = Array.from({ length: MAX_CACHED_INDEXES + 1 }, (_, i) => `2.${i}`);
  const { index, calls } = indexWith(
    Object.fromEntries(ids.map((id) => [`${prefix(id)}/_objects.json`, indexText("x")])),
  );
  for (const id of ids.slice(0, MAX_CACHED_INDEXES)) await index(deployment(id));
  // Using the oldest keeps it; the next new version drops the one after it instead.
  await index(deployment(ids[0] ?? ""));
  await index(deployment(ids[MAX_CACHED_INDEXES] ?? ""));
  assert.equal(calls.length, MAX_CACHED_INDEXES + 1);
  await index(deployment(ids[0] ?? ""));
  assert.equal(calls.length, MAX_CACHED_INDEXES + 1, "the recently used version stayed");
  await index(deployment(ids[1] ?? ""));
  assert.equal(calls.length, MAX_CACHED_INDEXES + 2, "the least recently used one was dropped");
});

test("versions without an index do not count toward MAX_CACHED_INDEXES", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const indexed = Array.from({ length: MAX_CACHED_INDEXES }, (_, i) => `2.${i}`);
    const unindexed = ["1.0", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7", "bad", "big"];
    const { index, calls } = indexWith({
      ...Object.fromEntries(indexed.map((id) => [`${prefix(id)}/_objects.json`, indexText("x")])),
      [`${prefix("2.99")}/_objects.json`]: indexText("x"),
      [`${prefix("bad")}/_objects.json`]: "{",
      [`${prefix("big")}/_objects.json`]: { size: MAX_OBJECT_INDEX_BYTES + 1, body: "{}" },
    });
    const all = [...indexed, ...unindexed];
    for (const id of all) await index(deployment(id));
    assert.equal(calls.length, all.length);
    for (const id of all) await index(deployment(id));
    assert.equal(calls.length, all.length, "no version was read again within its TTL");
    await index(deployment("2.99"));
    for (const id of unindexed) await index(deployment(id));
    assert.equal(calls.length, all.length + 1, "a new indexed version dropped no unindexed one");
    await index(deployment(indexed[0] ?? ""));
    assert.equal(calls.length, all.length + 2, "the bound still drops the oldest key set");
  } finally {
    error.mock.restore();
  }
});
