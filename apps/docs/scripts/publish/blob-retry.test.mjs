import assert from "node:assert/strict";
import { test } from "node:test";
import { BlobError, BlobServiceRateLimited } from "@vercel/blob";
import { backoffDelayMs, isBlobRateLimited, retryAfterMsOf, withBlobRetry } from "./blob-retry.mjs";

// A clock and a sleeper that agree with each other: sleeping advances time,
// so the total budget can be exhausted without waiting for it.
function fakeTime(start = 1_000_000) {
  let t = start;
  const slept = [];
  return {
    now: () => t,
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
    slept,
    advance: (ms) => {
      t += ms;
    },
  };
}

const quiet = () => {};

test("isBlobRateLimited recognises the SDK class and the shapes that survive bundling", () => {
  assert.equal(isBlobRateLimited(new BlobServiceRateLimited(60)), true);
  assert.equal(isBlobRateLimited(new BlobServiceRateLimited()), true);
  assert.equal(isBlobRateLimited(Object.assign(new Error("nope"), { status: 429 })), true);
  assert.equal(isBlobRateLimited(Object.assign(new Error("nope"), { statusCode: 429 })), true);
  // `get` fetches the object directly and reports a refused read only here.
  assert.equal(
    isBlobRateLimited(new BlobError("Failed to fetch blob: 429 Too Many Requests")),
    true,
  );
  // What is not a rate limit is never retried.
  assert.equal(
    isBlobRateLimited(new BlobError("Failed to fetch blob: 500 Internal Server Error")),
    false,
  );
  assert.equal(isBlobRateLimited(new Error("ECONNRESET")), false);
  assert.equal(isBlobRateLimited(Object.assign(new Error("x"), { status: 503 })), false);
  assert.equal(isBlobRateLimited(null), false);
  assert.equal(isBlobRateLimited("429"), false);
});

test("retryAfterMsOf reads the SDK's seconds and treats absence as unknown", () => {
  assert.equal(retryAfterMsOf(new BlobServiceRateLimited(60)), 60_000);
  assert.equal(retryAfterMsOf(new BlobServiceRateLimited()), 0);
  assert.equal(retryAfterMsOf(new BlobServiceRateLimited(0)), 0);
  assert.equal(retryAfterMsOf(Object.assign(new Error("x"), { retryAfter: Number.NaN })), 0);
  assert.equal(retryAfterMsOf(new Error("x")), 0);
});

const scheduledDelay = (attempt, jitter) =>
  backoffDelayMs({ attempt, retryAfterMs: 0, baseMs: 1_000, maxMs: 8_000, jitter: () => jitter });

const told = (jitter) =>
  backoffDelayMs({
    attempt: 7,
    retryAfterMs: 60_000,
    baseMs: 1_000,
    maxMs: 8_000,
    jitter: () => jitter,
  });

test("the backoff doubles from baseMs, caps at maxMs, and stays in the upper half of the ceiling", () => {
  assert.deepEqual(
    [
      scheduledDelay(1, 0),
      scheduledDelay(2, 0),
      scheduledDelay(3, 0),
      scheduledDelay(4, 0),
      scheduledDelay(5, 0),
    ],
    [500, 1_000, 2_000, 4_000, 4_000],
  );
  assert.deepEqual([scheduledDelay(1, 0.999), scheduledDelay(4, 0.999)], [999, 7_996]);
  // The store's own number wins over the schedule, with at most baseMs of spread.
  assert.equal(told(0), 60_000);
  assert.equal(told(0.5), 60_500);
});

test("a rate-limited call is retried and its eventual result returned", async () => {
  const time = fakeTime();
  let calls = 0;
  const result = await withBlobRetry(
    async () => {
      calls++;
      if (calls < 3) throw new BlobServiceRateLimited();
      return { url: "https://store/versions/x" };
    },
    { ...time, jitter: () => 0, onRetry: quiet },
  );
  assert.deepEqual(result, { url: "https://store/versions/x" });
  assert.equal(calls, 3);
  assert.deepEqual(time.slept, [500, 1_000]);
});

test("the store's retry-after is honoured over the exponential schedule", async () => {
  const time = fakeTime();
  let calls = 0;
  await withBlobRetry(
    async () => {
      calls++;
      if (calls === 1) throw new BlobServiceRateLimited(60);
      return "ok";
    },
    { ...time, jitter: () => 0, onRetry: quiet },
  );
  assert.deepEqual(time.slept, [60_000]);
});

test("once the budget is spent the original error is rethrown, not a wrapper", async () => {
  const time = fakeTime();
  const original = new BlobServiceRateLimited(60);
  let calls = 0;
  await assert.rejects(
    withBlobRetry(
      async () => {
        calls++;
        throw original;
      },
      { ...time, maxTotalMs: 150_000, jitter: () => 0, onRetry: quiet },
    ),
    (error) => error === original,
  );
  // 60s, 60s, then a third 60s wait would end at 180s > 150s: give up.
  assert.deepEqual(time.slept, [60_000, 60_000]);
  assert.equal(calls, 3);
});

test("a budget too small for even one wait fails on the first refusal", async () => {
  const time = fakeTime();
  const original = new BlobServiceRateLimited(60);
  await assert.rejects(
    withBlobRetry(
      async () => {
        throw original;
      },
      { ...time, maxTotalMs: 30_000, jitter: () => 0, onRetry: quiet },
    ),
    (error) => error === original,
  );
  assert.deepEqual(time.slept, []);
});

test("errors that are not a rate limit are not retried", async () => {
  const time = fakeTime();
  let calls = 0;
  const boom = new BlobError("Failed to fetch blob: 500 Internal Server Error");
  await assert.rejects(
    withBlobRetry(
      async () => {
        calls++;
        throw boom;
      },
      { ...time, onRetry: quiet },
    ),
    (error) => error === boom,
  );
  assert.equal(calls, 1);
  assert.deepEqual(time.slept, []);
});

test("onRetry is told the key, the attempt, the wait, what the store asked for, and the error", async () => {
  const time = fakeTime();
  const seen = [];
  let calls = 0;
  const first = new BlobServiceRateLimited(2);
  const second = new BlobServiceRateLimited();
  await withBlobRetry(
    async () => {
      calls++;
      if (calls === 1) throw first;
      if (calls === 2) throw second;
      return "ok";
    },
    {
      ...time,
      key: "versions/2.36/abc/index.html",
      jitter: () => 0,
      onRetry: (info) => seen.push(info),
    },
  );
  assert.deepEqual(seen, [
    {
      key: "versions/2.36/abc/index.html",
      attempt: 1,
      delayMs: 2_000,
      retryAfterMs: 2_000,
      error: first,
    },
    {
      key: "versions/2.36/abc/index.html",
      attempt: 2,
      delayMs: 1_000,
      retryAfterMs: 0,
      error: second,
    },
  ]);
});
