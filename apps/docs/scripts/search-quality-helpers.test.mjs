import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRuns, overlapAt, topPages } from "./search-quality-helpers.mjs";

test("topPages keeps each page once, in first-seen order, without anchors", () => {
  const results = [
    { type: "page", url: "/a" },
    { type: "heading", url: "/a#x" },
    { type: "page", url: "/b" },
    { type: "text", url: "/a#y" },
    { type: "page", url: "/c" },
  ];
  assert.deepEqual(topPages(results, 2), ["/a", "/b"]);
  assert.deepEqual(topPages(results, 10), ["/a", "/b", "/c"]);
});

test("overlapAt counts shared pages in the top k, over the longer list", () => {
  assert.equal(overlapAt(["/a", "/b", "/c"], ["/c", "/a", "/d"], 3), 2 / 3);
  assert.equal(overlapAt(["/a"], ["/a", "/b"], 5), 1 / 2);
  assert.equal(overlapAt([], [], 5), 1);
});

test("compareRuns reports mean overlap per mode and every query whose top 3 changed", () => {
  const before = {
    queries: [
      { query: "q1", results: { vector: ["/a", "/b", "/c", "/d"] } },
      { query: "q2", results: { vector: ["/a", "/b", "/c"] } },
    ],
  };
  const after = {
    queries: [
      { query: "q1", results: { vector: ["/a", "/b", "/c", "/e"] } },
      { query: "q2", results: { vector: ["/b", "/a", "/c"] } },
    ],
  };
  const { modes } = compareRuns(before, after);
  assert.equal(modes.vector.overlap5, (3 / 4 + 1) / 2);
  assert.equal(modes.vector.overlap10, (3 / 4 + 1) / 2);
  assert.deepEqual(modes.vector.top3Changed, [
    { query: "q2", before: ["/a", "/b", "/c"], after: ["/b", "/a", "/c"] },
  ]);
});

test("compareRuns refuses runs over different query sets", () => {
  const run = (query) => ({ queries: [{ query, results: { vector: [] } }] });
  assert.throws(() => compareRuns(run("a"), run("b")), /different queries/);
});
