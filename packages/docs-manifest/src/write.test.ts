import assert from "node:assert/strict";
import { test } from "node:test";
import { ManifestParseError, lineKey } from "./items.js";
import {
  GlobalConfigError,
  buildItemsPatch,
  createGlobalConfig,
  itemsToRecord,
  readManifestItems,
  writeManifestItems,
} from "./write.js";

type Call = { url: string; init: RequestInit };

function fakeFetch(response: { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

const target = { configId: "ecfg_123", teamId: "team_abc", token: "tok_secret" };

test("buildItemsPatch upserts every write and rejects illegal or duplicate keys", () => {
  const patch = buildItemsPatch([
    { key: lineKey("2.37"), value: { id: "2.37" } },
    { key: "mainline", value: "2.37" },
  ]);
  assert.deepEqual(patch, {
    items: [
      { operation: "upsert", key: "line_2-37", value: { id: "2.37" } },
      { operation: "upsert", key: "mainline", value: "2.37" },
    ],
  });
  // A null value is a delete, the rollback's way of removing an item the
  // failed publish created.
  assert.deepEqual(buildItemsPatch([{ key: lineKey("2.37"), value: null }]), {
    items: [{ operation: "delete", key: "line_2-37" }],
  });
  assert.throws(() => buildItemsPatch([{ key: "line:2.37", value: 1 }]), /illegal key/);
  assert.throws(
    () =>
      buildItemsPatch([
        { key: "a", value: 1 },
        { key: "a", value: 2 },
      ]),
    /duplicate key/,
  );
  assert.throws(() => buildItemsPatch([]), /at least one/);
});

test("writeManifestItems sends one PATCH with the bearer token and team id", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
  await writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "mainline", value: "2.37" }]);
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.ok(call);
  assert.equal(call.url, "https://api.vercel.com/v1/global-config/ecfg_123/items?teamId=team_abc");
  assert.equal(call.init.method, "PATCH");
  const headers = new Headers(call.init.headers);
  assert.equal(headers.get("authorization"), "Bearer tok_secret");
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(call.init.body)), {
    items: [{ operation: "upsert", key: "mainline", value: "2.37" }],
  });
});

test("writeManifestItems sends a delete for a null value and validates only the upserts", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
  await writeManifestItems({ ...target, fetch: fetchImpl }, [
    { key: "mainline", value: "2.36" },
    { key: lineKey("2.37"), value: null },
  ]);
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    items: [
      { operation: "upsert", key: "mainline", value: "2.36" },
      { operation: "delete", key: "line_2-37" },
    ],
  });
});

test("writeManifestItems rejects a malformed value and never calls fetch", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
  await assert.rejects(
    writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "mainline", value: "v2.37" }]),
    ManifestParseError,
  );
  assert.equal(calls.length, 0);
});

test("a failed write surfaces the API error without the token", async () => {
  const { fetchImpl } = fakeFetch({
    status: 403,
    body: { error: { code: "forbidden", message: "nope" } },
  });
  await assert.rejects(
    writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "mainline", value: "2.37" }]),
    (error: unknown) =>
      error instanceof GlobalConfigError &&
      error.status === 403 &&
      /forbidden/.test(error.message) &&
      !error.message.includes("tok_secret"),
  );
});

test("readManifestItems GETs the items endpoint", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { mainline: "2.37" } });
  const items = await readManifestItems({ ...target, fetch: fetchImpl });
  assert.deepEqual(items, { mainline: "2.37" });
  const call = calls[0];
  assert.ok(call);
  assert.equal(call.init.method, "GET");
  assert.equal(call.url, "https://api.vercel.com/v1/global-config/ecfg_123/items?teamId=team_abc");
});

test("createGlobalConfig POSTs the slug and returns the new id", async () => {
  const { fetchImpl, calls } = fakeFetch({
    status: 200,
    body: { id: "ecfg_new", slug: "docs-versions", itemCount: 0 },
  });
  const created = await createGlobalConfig({
    teamId: "team_abc",
    token: "tok_secret",
    slug: "docs-versions",
    fetch: fetchImpl,
  });
  assert.deepEqual(created, { id: "ecfg_new", slug: "docs-versions" });
  const call = calls[0];
  assert.ok(call);
  assert.equal(call.url, "https://api.vercel.com/v1/global-config?teamId=team_abc");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(JSON.parse(String(call.init.body)), { slug: "docs-versions" });
  await assert.rejects(
    createGlobalConfig({ teamId: "t", token: "x", slug: "bad slug!", fetch: fetchImpl }),
    /slug/,
  );
});

test("readManifestItems normalises the REST array shape into a key-to-value map", async () => {
  const { fetchImpl } = fakeFetch({
    status: 200,
    body: [
      { key: "mainline", value: "2.37", createdAt: 1, updatedAt: 1, edgeConfigId: "ecfg_123" },
      {
        key: "greeting",
        value: "hello world",
        createdAt: 1,
        updatedAt: 1,
        edgeConfigId: "ecfg_123",
      },
    ],
  });
  const items = await readManifestItems({ ...target, fetch: fetchImpl });
  assert.deepEqual(items, { mainline: "2.37", greeting: "hello world" });
});

test("itemsToRecord accepts both shapes and rejects malformed entries", () => {
  assert.deepEqual(itemsToRecord(undefined), {});
  assert.deepEqual(itemsToRecord({ mainline: "2.37" }), { mainline: "2.37" });
  assert.deepEqual(itemsToRecord([{ key: "a", value: 1 }]), { a: 1 });
  assert.throws(() => itemsToRecord([{ value: 1 }]), /string key/);
  assert.throws(() => itemsToRecord("nope"), /neither/);
});

test("writeManifestItems rejects a malformed banner and never calls fetch", async () => {
  // The reader tolerates all of these (a bad banner must not 503 a router
  // isolate); the writer must not, or the typo reaches the store unseen.
  const bad: unknown[] = [
    {
      enabled: true,
      legacyBase: "http://coder.com/docs",
      betaBase: "https://coder.com/beta-docs",
    },
    {
      enabled: "false",
      legacyBase: "https://coder.com/docs",
      betaBase: "https://coder.com/beta-docs",
    },
    { enabled: "false" },
  ];
  for (const value of bad) {
    const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
    await assert.rejects(
      writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "banner", value }]),
      ManifestParseError,
      JSON.stringify(value),
    );
    assert.equal(calls.length, 0);
  }
});

test("writeManifestItems rejects a malformed feedback item and never calls fetch", async () => {
  const bad: unknown[] = [
    { enabled: "yes", muted: [] },
    { enabled: true, muted: ["/v2.36/../x"] },
    { enabled: true, muted: [], message: "x".repeat(201) },
  ];
  for (const value of bad) {
    const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
    await assert.rejects(
      writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "feedback", value }]),
      ManifestParseError,
      JSON.stringify(value),
    );
    assert.equal(calls.length, 0);
  }
});

test("a Global Config id that is not ecfg_ plus alphanumerics never reaches the API path", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: {} });
  for (const configId of ["ecfg_1/../../x", "ecfg_1?x=1", "ecfg_", "abc", "ecfg_1#", ""]) {
    const bad = { ...target, configId, fetch: fetchImpl };
    await assert.rejects(readManifestItems(bad), /configId/, configId);
    await assert.rejects(
      writeManifestItems(bad, [{ key: "mainline", value: "2.37" }]),
      /configId/,
      configId,
    );
  }
  assert.deepEqual(calls, []);
});
