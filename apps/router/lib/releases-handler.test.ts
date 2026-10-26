import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ReleaseSchedule } from "@coder/docs-config";
import { createReleasesHandler } from "./releases-handler.js";

const CACHEABLE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const schedule = (latestTag: string): ReleaseSchedule => ({
  schemaVersion: 1,
  generatedAt: "2026-09-30T12:00:00.000Z",
  rows: [
    {
      minor: "2.36",
      status: "stable",
      esr: false,
      releasedAt: "2026-08-04T10:36:41Z",
      firstTag: "v2.36.0",
      latestTag,
    },
  ],
});

function clock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

test("serves the schedule with a shared-cache rule every hop keeps", async () => {
  const handler = createReleasesHandler({ load: async () => schedule("v2.36.6") });
  const response = await handler();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), CACHEABLE);
  assert.equal(response.headers.get("cdn-cache-control"), CACHEABLE);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await response.json(), schedule("v2.36.6"));
});

test("fetches once per TTL, sharing one fetch between concurrent requests", async () => {
  const time = clock();
  let loads = 0;
  const handler = createReleasesHandler({
    load: async () => schedule(`v2.36.${++loads}`),
    ttlMs: 1000,
    now: time.now,
  });
  const [a, b] = await Promise.all([handler(), handler()]);
  assert.equal((await a.json()).rows[0].latestTag, "v2.36.1");
  assert.equal((await b.json()).rows[0].latestTag, "v2.36.1");
  time.advance(999);
  assert.equal((await (await handler()).json()).rows[0].latestTag, "v2.36.1");
  time.advance(1);
  assert.equal((await (await handler()).json()).rows[0].latestTag, "v2.36.2");
  assert.equal(loads, 2);
});

test("a failed refresh keeps serving the last good schedule and backs off before retrying", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const time = clock();
  let fail = false;
  let loads = 0;
  const handler = createReleasesHandler({
    load: async () => {
      loads++;
      if (fail) throw new Error("GitHub answered 502");
      return schedule("v2.36.6");
    },
    ttlMs: 1000,
    retryMs: 100,
    now: time.now,
  });
  await handler();
  fail = true;
  time.advance(1000);
  const stale = await handler();
  assert.equal(stale.status, 200);
  assert.equal((await stale.json()).rows[0].latestTag, "v2.36.6");
  assert.match(String(error.mock.calls[0]?.arguments[0]), /serving the last good copy/);
  assert.equal(loads, 2);
  time.advance(99);
  assert.equal((await handler()).status, 200);
  assert.equal(loads, 2);
  time.advance(1);
  await handler();
  assert.equal(loads, 3);
});

test("with no schedule at all the answer is a 503 no cache keeps", async () => {
  mock.method(console, "error", () => {});
  const time = clock();
  let fail = true;
  let loads = 0;
  const handler = createReleasesHandler({
    load: async () => {
      loads++;
      if (fail) throw new Error("GitHub answered 401");
      return schedule("v2.36.6");
    },
    retryMs: 100,
    now: time.now,
  });
  const failed = await handler();
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.equal(failed.headers.get("cdn-cache-control"), "no-store");
  fail = false;
  // Inside the backoff the 503 stands without another fetch.
  assert.equal((await handler()).status, 503);
  assert.equal(loads, 1);
  // After it, the next request tries again rather than waiting out a TTL.
  time.advance(100);
  assert.equal((await handler()).status, 200);
  mock.restoreAll();
});

test("a schedule that fails validation is never cached or served", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    const valid = schedule("v2.36.6");
    const rows = valid.rows.map((row) => ({ ...row, releasedAt: "not a date" }));
    const handler = createReleasesHandler({ load: async () => ({ ...valid, rows }) });
    const response = await handler();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    error.mock.restore();
  }
});
