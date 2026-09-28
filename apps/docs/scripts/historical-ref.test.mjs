import assert from "node:assert/strict";
import { test } from "node:test";
import { floorFromItems, newestTagOnLine } from "./historical-ref.mjs";
import { DEFAULT_FLOOR } from "./publish/reconcile.mjs";

test("newestTagOnLine picks the highest patch release on the line, numerically", () => {
  const tags = { "v2.29.1": "a", "v2.29.19": "b", "v2.29.9": "c", "v2.3.40": "d", "v2.290.0": "e" };
  assert.equal(newestTagOnLine(tags, "2.29"), "v2.29.19");
  assert.equal(newestTagOnLine(tags, "2.3"), "v2.3.40");
  assert.equal(newestTagOnLine(tags, "2.30"), undefined);
});

test("floorFromItems reads the support matrix's oldest line", () => {
  const items = { support: { 2.37: "mainline", 2.29: "esr", 2.34: "esr" } };
  assert.equal(floorFromItems(items), "2.29");
});

test("floorFromItems falls back to the reconciler's default floor on an empty matrix", () => {
  assert.equal(floorFromItems({}), DEFAULT_FLOOR);
});
