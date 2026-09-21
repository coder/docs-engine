import assert from "node:assert/strict";
import test from "node:test";
import { create, insertMultiple, save } from "zbsearch";
import { DIMENSIONS } from "./config.js";
import {
  createKeywordIndex,
  createVectorIndex,
  displayText,
  fuseResults,
  isDocUrl,
  keywordSearch,
  vectorSearch,
} from "./core.js";
import type { SearchPageResult } from "./core.js";

const result = (pageId: string): SearchPageResult => ({
  pageId,
  title: pageId,
  url: pageId,
  snippet: pageId,
  score: 99,
});
test("fusion gives a vector-only result exactly three times a same-rank keyword result", () => {
  const [vector, keyword] = fuseResults([result("/keyword")], [result("/vector")]);
  assert.equal(vector?.pageId, "/vector");
  assert.ok(vector && keyword);
  assert.ok(Math.abs(vector.score / keyword.score - 3) < 1e-12);
  assert.equal(vector.vectorRank, 1);
  assert.equal(keyword.keywordRank, 1);
});
test("fusion sums fixed weights for overlapping pages and preserves lexical fallback", () => {
  const fused = fuseResults([result("/a"), result("/b")], [result("/b"), result("/a")]);
  assert.equal(fused[0]?.pageId, "/b");
  assert.ok(Math.abs((fused[0]?.score ?? 0) - (0.75 / 61 + 0.25 / 62)) < 1e-12);
  assert.deepEqual(
    fuseResults([result("/a"), result("/b")], []).map((r) => r.pageId),
    ["/a", "/b"],
  );
});
test("exact vector search normalizes, deduplicates pages and rejects corrupt data", () => {
  const chunks = ["/a", "/a", "/b"].map((page_id, i) => ({
    id: String(i),
    page_id,
    title: page_id,
    url: page_id,
    content: "body",
    heading: "Configure <your-token>",
    breadcrumbs: ["Administration", "Authentication"],
  }));
  const buffer = new ArrayBuffer(3 * DIMENSIONS * 4);
  const data = new DataView(buffer);
  data.setFloat32(0, 2, true);
  data.setFloat32(DIMENSIONS * 4, 4, true);
  data.setFloat32((2 * DIMENSIONS + 1) * 4, 1, true);
  const index = createVectorIndex(chunks, buffer);
  const query = Array<number>(DIMENSIONS).fill(0);
  query[0] = 3;
  const hits = vectorSearch(index, query);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.pageId, "/a");
  assert.equal(hits[0]?.pageUrl, "/a");
  assert.deepEqual(hits[0]?.breadcrumbs, ["Administration", "Authentication"]);
  assert.deepEqual(
    hits[0]?.matches?.map(({ type, content }) => ({ type, content })),
    [
      { type: "heading", content: "Configure <your-token>" },
      { type: "text", content: "body" },
    ],
  );
  assert.throws(() => createVectorIndex(chunks, new ArrayBuffer(4)));
  assert.throws(() => vectorSearch(index, [1, 2]));
  data.setFloat32(0, Number.NaN, true);
  assert.throws(() => createVectorIndex(chunks, buffer), /Non-finite/);
});

test("keyword results retain breadcrumbs, headings, and all matching snippets", async () => {
  const db = create({
    schema: {
      content: "string",
      page_id: "string",
      type: "string",
      url: "string",
      breadcrumbs: "string[]",
    },
  });
  await insertMultiple(db, [
    {
      id: "/admin",
      page_id: "/admin",
      type: "page",
      content: "Administration",
      url: "/admin",
      breadcrumbs: ["Docs", "Manage &amp; configure"],
    },
    {
      id: "heading",
      page_id: "/admin",
      type: "heading",
      content: "OIDC setup",
      url: "/admin#oidc",
    },
    {
      id: "text",
      page_id: "/admin",
      type: "text",
      content: "OIDC uses &lt;your-token&gt;",
      url: "/admin#oidc",
    },
    {
      id: "other",
      page_id: "/admin",
      type: "heading",
      content: "OIDC claims",
      url: "/admin#claims",
    },
  ]);
  const results = await keywordSearch(
    createKeywordIndex({ ...save(db), type: "advanced" }),
    "oidc",
  );
  assert.equal(results.length, 1);
  assert.equal(results[0]?.pageUrl, "/admin");
  assert.deepEqual(results[0]?.breadcrumbs, ["Docs", "Manage & configure"]);
  assert.deepEqual(
    new Set(results[0]?.matches?.map(({ id }) => id)),
    new Set(["heading", "text", "other"]),
  );
  assert.deepEqual(
    results[0]?.matches?.find(({ id }) => id === "text"),
    {
      id: "text",
      type: "text",
      content: "OIDC uses <your-token>",
      url: "/admin#oidc",
    },
  );
});

test("fusion keeps semantic headings first, deduplicates matches and retains page ancestry", () => {
  const heading = { id: "heading", type: "heading" as const, content: "Login", url: "/sso#login" };
  const lexical = {
    ...result("/sso"),
    pageUrl: "/sso",
    breadcrumbs: ["Administration"],
    matches: [
      heading,
      { id: "claims", type: "heading" as const, content: "Claims", url: "/sso#claims" },
    ],
  };
  const semantic = {
    ...result("/sso"),
    url: "/sso#login",
    matches: [{ ...heading, id: "chunk:heading" }],
  };
  const [fused] = fuseResults([lexical], [semantic]);
  assert.equal(fused?.url, "/sso#login");
  assert.equal(fused?.pageUrl, "/sso");
  assert.deepEqual(fused?.breadcrumbs, ["Administration"]);
  assert.deepEqual(
    fused?.matches?.map(({ content }) => content),
    ["Login", "Claims"],
  );
});
test("display text preserves configuration identifiers and source links stay relative", () => {
  assert.equal(displayText("`CODER_AI_BUDGET_POLICY`"), "CODER_AI_BUDGET_POLICY");
  assert.ok(isDocUrl("/@2.36/admin#setting"));
  for (const url of ["javascript:alert(1)", "//evil.test", "/../escape", "/\\evil.test"])
    assert.equal(isDocUrl(url), false);
});
