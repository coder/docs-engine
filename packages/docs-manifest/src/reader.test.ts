import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { createManifestReader } from "./reader.js";

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("fetches once, then serves the cached manifest until the ttl passes", async () => {
  const time = clock();
  let calls = 0;
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      return fixtureItems;
    },
    ttlMs: 60_000,
    now: time.now,
  });
  const first = await reader.read();
  assert.equal(first.manifest.mainline, "2.37");
  assert.equal(first.fetchedAt, 1_000_000);
  time.advance(59_999);
  const second = await reader.read();
  assert.equal(calls, 1);
  assert.equal(second.fetchedAt, 1_000_000);
  time.advance(1);
  await reader.read();
  assert.equal(calls, 2);
});

test("concurrent reads share one in-flight fetch", async () => {
  let calls = 0;
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return fixtureItems;
    },
  });
  await Promise.all([reader.read(), reader.read(), reader.read()]);
  assert.equal(calls, 1);
});

test("serves the last good manifest when a refresh fails, and reports the error", async () => {
  const time = clock();
  let fail = false;
  const errors: unknown[] = [];
  const reader = createManifestReader({
    getAll: async () => {
      if (fail) throw new Error("network down");
      return fixtureItems;
    },
    ttlMs: 60_000,
    now: time.now,
    onError: (error) => errors.push(error),
  });
  const first = await reader.read();
  fail = true;
  time.advance(60_000);
  const stale = await reader.read();
  assert.equal(stale.manifest, first.manifest);
  assert.equal(stale.fetchedAt, first.fetchedAt);
  assert.equal(errors.length, 1);
});

test("throws when the very first fetch fails or returns unparsable items", async () => {
  const failing = createManifestReader({
    getAll: async () => {
      throw new Error("boom");
    },
  });
  await assert.rejects(failing.read(), /boom/);
  const unparsable = createManifestReader({ getAll: async () => ({ mainline: "nope" }) });
  await assert.rejects(unparsable.read(), /mainline/);
});

test("suppresses refresh retries until retryAfterMs elapses after a failure, serving the stale snapshot", async () => {
  const time = clock(0);
  let calls = 0;
  let fail = false;
  const errors: unknown[] = [];
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      if (fail) throw new Error("network down");
      return fixtureItems;
    },
    ttlMs: 0,
    retryAfterMs: 10_000,
    now: time.now,
    onError: (error) => errors.push(error),
  });
  const first = await reader.read();
  assert.equal(calls, 1);

  fail = true;
  time.advance(1);
  const failedAttempt = await reader.read();
  assert.equal(calls, 2);
  assert.equal(failedAttempt.fetchedAt, first.fetchedAt);
  assert.equal(errors.length, 1);

  time.advance(5_000);
  const stillStale = await reader.read();
  assert.equal(calls, 2, "no new fetch inside the retry window");
  assert.equal(stillStale.fetchedAt, first.fetchedAt);
  assert.equal(errors.length, 1);

  time.advance(5_000);
  await reader.read();
  assert.equal(calls, 3, "a fetch is attempted again once retryAfterMs has passed");
});

test("before any snapshot exists, rejects reads inside the retry window without a new fetch", async () => {
  const time = clock(0);
  let calls = 0;
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      throw new Error("boom");
    },
    retryAfterMs: 10_000,
    now: time.now,
  });
  await assert.rejects(reader.read(), /boom/);
  assert.equal(calls, 1);

  time.advance(5_000);
  await assert.rejects(reader.read(), /boom/);
  assert.equal(calls, 1, "still just the one call inside the retry window");

  time.advance(5_000);
  await assert.rejects(reader.read(), /boom/);
  assert.equal(calls, 2, "a new fetch is attempted once retryAfterMs has passed");
});
