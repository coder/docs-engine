import assert from "node:assert/strict";
import test from "node:test";
import { DIMENSIONS } from "./config.js";
import { createVectorIndex, displayText, fuseResults, isDocUrl, vectorSearch } from "./core.js";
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
  assert.throws(() => createVectorIndex(chunks, new ArrayBuffer(4)));
  assert.throws(() => vectorSearch(index, [1, 2]));
  data.setFloat32(0, Number.NaN, true);
  assert.throws(() => createVectorIndex(chunks, buffer), /Non-finite/);
});
test("display text preserves configuration identifiers and source links stay relative", () => {
  assert.equal(displayText("`CODER_AI_BUDGET_POLICY`"), "CODER_AI_BUDGET_POLICY");
  assert.ok(isDocUrl("/@2.36/admin#setting"));
  for (const url of ["javascript:alert(1)", "//evil.test", "/../escape", "/\\evil.test"])
    assert.equal(isDocUrl(url), false);
});
