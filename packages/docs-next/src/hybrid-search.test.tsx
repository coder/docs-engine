import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { SortedResult } from "fumadocs-core/search";
import { hybridSearchClient, preloadSemanticIndex } from "./hybrid-search.js";

const KEYWORD: SortedResult[] = [{ id: "/k", type: "page", url: "/k", content: "Keyword" }];
const keyword = { search: async () => KEYWORD };

const META = {
  format: 1,
  model: "test",
  dims: 2,
  tokens: "../../_next/static/semantic-search/tokens.i8",
  vectors: "../../_next/static/semantic-search/vectors.i8",
  vocab: ["[UNK]", "agent"],
  pages: [{ url: "/v", title: "Vector" }],
  sections: [{ page: 0, url: "/v" }],
};
const FILES: Record<string, BodyInit> = {
  "/api/search-semantic/meta.json": JSON.stringify(META),
  "/_next/static/semantic-search/tokens.i8": new Uint8Array([0, 0, 100, 0]),
  "/_next/static/semantic-search/vectors.i8": new Uint8Array([127, 0]),
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function serve(files: Record<string, BodyInit>) {
  const requested: string[] = [];
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const { pathname } = new URL(String(input));
    requested.push(pathname);
    const body = files[pathname];
    return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return requested;
}

test("search answers with keyword results while the semantic index is missing, and retries it later", async () => {
  const requested = serve({});
  const warn = console.warn;
  console.warn = () => {};
  try {
    const client = hybridSearchClient("/missing/api/search", keyword);
    assert.deepEqual(await client.search("agent"), KEYWORD);
    assert.equal(await preloadSemanticIndex("/missing/api/search"), undefined);
    assert.deepEqual(await client.search("agent"), KEYWORD);
    await preloadSemanticIndex("/missing/api/search");
    assert.ok(requested.filter((path) => path.endsWith("meta.json")).length >= 2);
  } finally {
    console.warn = warn;
  }
});

test("search fuses the semantic index, resolving its tables relative to meta.json, once it has loaded", async () => {
  const requested = serve(FILES);
  const client = hybridSearchClient("/api/search", keyword);
  assert.ok(await preloadSemanticIndex("/api/search"));
  assert.deepEqual(
    (await client.search("agent")).map((item) => item.url),
    ["/v", "/k"],
  );
  assert.deepEqual(requested.sort(), Object.keys(FILES).sort());
});
