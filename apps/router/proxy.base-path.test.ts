import assert from "node:assert/strict";
import { test } from "node:test";
import { getRewrittenUrl, isRewrite } from "next/experimental/testing/server";
import { NextRequest } from "next/server";

// `proxy.ts` reads `ROUTER_BASE_PATH` at module load, so this env var must be
// set before the module is imported; a separate test file (each test file
// runs in its own worker) keeps this from leaking into proxy.test.ts, which
// exercises the no-base-path behaviour.
process.env.ROUTER_BASE_PATH = "/beta-docs";
const { proxy } = await import("./proxy.js");

test("under a configured ROUTER_BASE_PATH, the router's own /versions.json is reachable at <basePath>/versions.json", async () => {
  const response = await proxy(new NextRequest("https://docs.example/beta-docs/versions.json"));
  assert.equal(isRewrite(response), true);
  assert.equal(getRewrittenUrl(response), "https://docs.example/versions.json");
});

test("under a configured ROUTER_BASE_PATH, the router's own /favicon.ico is reachable at <basePath>/favicon.ico", async () => {
  const response = await proxy(new NextRequest("https://docs.example/beta-docs/favicon.ico"));
  assert.equal(isRewrite(response), true);
  assert.equal(getRewrittenUrl(response), "https://docs.example/favicon.ico");
});
