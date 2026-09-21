import assert from "node:assert/strict";
import { test } from "node:test";
import { previousItems } from "./rollback.mjs";

test("previousItems keeps the current value of every key the publish will overwrite", () => {
  const current = {
    "line_2-37": { id: "2.37", deployment: "https://old" },
    mainline: "2.36",
    support: { 2.36: "mainline" },
    "tag_2-36-4": { id: "2.36.4" },
  };
  const next = {
    "line_2-37": { id: "2.37", deployment: "https://new" },
    mainline: "2.37",
    support: { 2.37: "mainline" },
  };
  assert.deepEqual(previousItems(current, next), {
    "line_2-37": { id: "2.37", deployment: "https://old" },
    mainline: "2.36",
    support: { 2.36: "mainline" },
  });
});

test("a key the store has never held has nothing to restore", () => {
  assert.deepEqual(
    previousItems({ mainline: "2.37" }, { "tag_2-37-1": { id: "2.37.1" }, support: {} }),
    {},
  );
});
