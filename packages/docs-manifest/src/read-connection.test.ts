import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReadConnection, readManifestItemsWithConnection } from "./read-connection.js";
import { GlobalConfigError } from "./write.js";

const CONNECTION = "https://edge-config.vercel.com/ecfg_abc123?token=read-token";

test("parses the connection string Vercel gives a connected project", () => {
  assert.deepEqual(parseReadConnection(CONNECTION), {
    baseUrl: "https://edge-config.vercel.com/ecfg_abc123",
    token: "read-token",
  });
  assert.deepEqual(parseReadConnection("https://global-config.vercel.com/ecfg_abc123?token=t"), {
    baseUrl: "https://global-config.vercel.com/ecfg_abc123",
    token: "t",
  });
});

test("tolerates the trailing newline a pasted secret can carry", () => {
  assert.deepEqual(parseReadConnection(`${CONNECTION}\r\n`), parseReadConnection(CONNECTION));
});

test("refuses any other host, scheme, path or a missing token without echoing the string", () => {
  for (const bad of [
    "not a url secret-token",
    "http://edge-config.vercel.com/ecfg_abc123?token=secret-token",
    "https://edge-config.vercel.com.example.invalid/ecfg_abc123?token=secret-token",
    "https://example.invalid/ecfg_abc123?token=secret-token",
    "https://edge-config.vercel.com/ecfg_abc123/items?token=secret-token",
    "https://edge-config.vercel.com/store?token=secret-token",
    "https://edge-config.vercel.com/ecfg_abc123",
  ]) {
    assert.throws(
      () => parseReadConnection(bad),
      (error: unknown) => error instanceof Error && !error.message.includes("secret-token"),
      bad,
    );
  }
});

test("reads every item with the read token and asks for a consistent read", async () => {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const items = await readManifestItemsWithConnection(CONNECTION, (async (url, init) => {
    requests.push({ url: String(url), headers: init?.headers as Record<string, string> });
    return new Response(JSON.stringify({ mainline: "2.37" }), { status: 200 });
  }) as typeof fetch);
  assert.deepEqual(items, { mainline: "2.37" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://edge-config.vercel.com/ecfg_abc123/items?version=1");
  assert.equal(requests[0]?.headers.authorization, "Bearer read-token");
  assert.equal(requests[0]?.headers["x-edge-config-min-updated-at"], `${Number.MAX_SAFE_INTEGER}`);
});

test("a failed read throws GlobalConfigError with the status and no token", async () => {
  await assert.rejects(
    readManifestItemsWithConnection(
      CONNECTION,
      (async () => new Response("unauthorized", { status: 401 })) as typeof fetch,
    ),
    (error: unknown) =>
      error instanceof GlobalConfigError &&
      error.status === 401 &&
      !error.message.includes("read-token"),
  );
});

test("a failed read caps the response body it quotes", async () => {
  const body = `<html>${"x".repeat(10_000)}</html>`;
  await assert.rejects(
    readManifestItemsWithConnection(
      CONNECTION,
      (async () => new Response(body, { status: 502 })) as typeof fetch,
    ),
    (error: unknown) =>
      error instanceof GlobalConfigError &&
      error.message.includes("<html>x") &&
      error.message.length < 600,
  );
});
