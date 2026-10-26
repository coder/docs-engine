import assert from "node:assert/strict";
import { test } from "node:test";
import { MAINLINE_KEY, lineKey } from "./items.js";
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

const badLine = (id: string) => ({
  ...(fixtureItems[lineKey(id)] as Record<string, unknown>),
  sha: "not-a-sha",
});

/** A reader whose store answers `items[0]` first and `items[1]` on every refresh after the ttl. */
function warmReader(next: Record<string, unknown>) {
  const time = clock();
  let calls = 0;
  const skipped: string[] = [];
  const reader = createManifestReader({
    getAll: async () => (calls++ === 0 ? fixtureItems : next),
    ttlMs: 60_000,
    now: time.now,
    onInvalidItem: (key) => skipped.push(key),
  });
  return { reader, time, skipped };
}

test("a warm reader keeps the last good mainline line when its item turns malformed", async () => {
  const { reader, time, skipped } = warmReader({
    ...fixtureItems,
    [lineKey("2.37")]: badLine("2.37"),
  });
  const before = await reader.read();
  time.advance(60_000);
  const { manifest } = await reader.read();
  assert.deepEqual(skipped, [lineKey("2.37")]);
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual(manifest.lines.get("2.37"), before.manifest.lines.get("2.37"));
  assert.deepEqual([...manifest.lines.keys()], ["2.37", "2.36"]);
});

test("a warm reader keeps the last good mainline when the mainline item turns malformed", async () => {
  const { reader, time, skipped } = warmReader({ ...fixtureItems, [MAINLINE_KEY]: "latest" });
  await reader.read();
  time.advance(60_000);
  const { manifest } = await reader.read();
  assert.deepEqual(skipped, [MAINLINE_KEY]);
  assert.equal(manifest.mainline, "2.37");
});

test("a warm reader still takes the store's good changes alongside a malformed item", async () => {
  const { reader, time } = warmReader({
    ...fixtureItems,
    [lineKey("2.36")]: badLine("2.36"),
    [MAINLINE_KEY]: "2.36",
  });
  await reader.read();
  time.advance(60_000);
  const { manifest } = await reader.read();
  assert.equal(manifest.mainline, "2.36");
  assert.equal(
    manifest.lines.get("2.36")?.sha,
    (fixtureItems[lineKey("2.36")] as { sha: string }).sha,
  );
});

test("a cold reader skips a malformed item that is not the mainline's and serves the rest", async () => {
  const skipped: string[] = [];
  const reader = createManifestReader({
    getAll: async () => ({ ...fixtureItems, [lineKey("2.36")]: badLine("2.36") }),
    onInvalidItem: (key) => skipped.push(key),
  });
  const { manifest } = await reader.read();
  assert.deepEqual([...manifest.lines.keys()], ["2.37"]);
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual(skipped, [lineKey("2.36")]);
});

test("a cold reader refuses a manifest whose mainline it cannot serve, rather than 404 the root", async () => {
  for (const items of [
    { ...fixtureItems, [lineKey("2.37")]: badLine("2.37") },
    { ...fixtureItems, [MAINLINE_KEY]: "latest" },
  ]) {
    const reader = createManifestReader({ getAll: async () => items, onInvalidItem: () => {} });
    await assert.rejects(reader.read(), /mainline/);
  }
});
