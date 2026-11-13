import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as {
  headers: HeaderRule[];
  git?: { deploymentEnabled?: boolean | Record<string, boolean> };
};

test("Vercel builds the router from Git for main only", () => {
  // Every other branch is previewed by router-pr-preview.yml, behind a reviewer.
  assert.deepEqual(config.git?.deploymentEnabled, { "**": false, main: true });
});

test("the router's global header rule carries the browser security headers", () => {
  const global = config.headers.find((rule) => rule.source === "/(.*)");
  assert.ok(global, "vercel.json has no rule for every path");
  const headers = new Map(global.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(
    headers.get("permissions-policy"),
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  );
  assert.equal(headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(headers.get("cross-origin-opener-policy"), "same-origin");
});
