import assert from "node:assert/strict";
import { test } from "node:test";
import { probe, samplePage, smokeTargets } from "./smoke.mjs";

const index = {
  files: [
    { path: "beta-docs/@0.1/index.html" },
    { path: "beta-docs/@0.1/_next/static/chunks/a.js" },
    { path: "beta-docs/@0.1/admin/index.html" },
    { path: "beta-docs/@0.1/admin/users/index.html" },
    { path: "beta-docs/@0.1/admin/users.md" },
    { path: "beta-docs/@0.1/llms.txt" },
  ],
};
const line = { kind: "line", id: "0.1", ref: "release/0.1", root: false };

test("samplePage picks the shortest bare page under the prefix, never the root or an asset", () => {
  assert.equal(samplePage(index, "beta-docs/@0.1"), "admin");
  assert.equal(samplePage({ files: [{ path: "beta-docs/index.html" }] }, "beta-docs"), undefined);
  assert.equal(
    samplePage({ files: [{ path: "index.html" }, { path: "guide/index.html" }] }, ""),
    "guide",
  );
});

test("smokeTargets asks for the version root, its bare form, and one bare page through the public site", () => {
  const targets = smokeTargets({
    plan: line,
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    index,
  });
  assert.deepEqual(
    targets.map((t) => t.url),
    [
      "https://coder.com/beta-docs/@0.1/",
      "https://coder.com/beta-docs/@0.1",
      "https://coder.com/beta-docs/@0.1/admin",
    ],
  );
  // The mainline is laid out at the root: no bare version root, and pages sit directly under the base path.
  const root = smokeTargets({
    plan: { kind: "line", id: "0.2", ref: "release/0.2", root: true },
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    index: { files: [{ path: "beta-docs/index.html" }, { path: "beta-docs/admin/index.html" }] },
  });
  assert.deepEqual(
    root.map((t) => t.url),
    ["https://coder.com/beta-docs/", "https://coder.com/beta-docs/admin"],
  );
  assert.throws(
    () =>
      smokeTargets({
        plan: line,
        basePath: "/beta-docs",
        siteUrl: "https://coder.com/docs",
        index,
      }),
    /does not end with the base path/,
  );
  // The variable may carry a trailing slash; the URLs must not carry a double one.
  const slashed = smokeTargets({
    plan: line,
    basePath: "/beta-docs/",
    siteUrl: "https://coder.com/beta-docs/",
    index,
  });
  assert.deepEqual(
    slashed.map((t) => t.url),
    targets.map((t) => t.url),
  );
});

function fakeFetch(script) {
  let call = 0;
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    const status = script[Math.min(call++, script.length - 1)];
    return {
      status,
      headers: new Headers(status === 200 ? { "content-type": "text/html; charset=utf-8" } : {}),
    };
  };
  return { fetch, seen };
}

test("probe passes only after two consecutive all-200 rounds past the settle time, with a fresh query each time", async () => {
  const targets = [
    { label: "a", url: "https://x/a" },
    { label: "b", url: "https://x/b" },
  ];
  // Round 1: a 500 (old version), round 2 onward: 200.
  const { fetch, seen } = fakeFetch([500, 200, 200, 200, 200, 200]);
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    const sleep = async (ms) => {
      clock += ms;
    };
    const result = await probe(targets, {
      fetch,
      sleep,
      attempts: 10,
      intervalMs: 10_000,
      settleMs: 70_000,
    });
    assert.equal(result.ok, true);
    // Rounds 2-8 are all green but the settle time only passes at t=70s (round 8).
    assert.equal(result.rounds.length, 8);
    assert.ok(
      new Set(seen).size === seen.length,
      "every request carries a distinct cache-busting query",
    );
    assert.match(seen[0], /\?smoke=0-1$/);
  } finally {
    Date.now = realNow;
  }
});

test("probe fails when a target never comes back", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const { fetch } = fakeFetch([503]);
  const result = await probe(targets, {
    fetch,
    sleep: async () => {},
    attempts: 3,
    intervalMs: 0,
    settleMs: 0,
  });
  assert.equal(result.ok, false);
  assert.equal(result.rounds.length, 3);
  assert.equal(result.rounds.at(-1)[0].status, 503);
});

const hangingFetch = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });

test("probe times out a hanging request and counts it as a failed round", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const result = await probe(targets, {
    fetch: hangingFetch,
    sleep: async () => {},
    attempts: 1,
    timeoutMs: 20,
  });
  assert.equal(result.ok, false);
  assert.match(result.rounds[0][0].type, /TimeoutError|timeout/i);
});

const resetFetch = async () => {
  throw new Error("ECONNRESET");
};

test("probe treats a thrown fetch as a failed round, not a crash", async () => {
  const targets = [{ label: "a", url: "https://x/a" }];
  const result = await probe(targets, { fetch: resetFetch, sleep: async () => {}, attempts: 1 });
  assert.equal(result.ok, false);
  assert.match(result.rounds[0][0].type, /ECONNRESET/);
});
