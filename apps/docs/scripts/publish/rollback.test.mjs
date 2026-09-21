import assert from "node:assert/strict";
import { test } from "node:test";
import { previousItems } from "./rollback.mjs";

test("previousItems keeps the current value of every key the publish writes, and null for a new one", () => {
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
    "tag_2-37-1": { id: "2.37.1" },
  };
  assert.deepEqual(previousItems(current, next), {
    "line_2-37": { id: "2.37", deployment: "https://old" },
    mainline: "2.36",
    support: { 2.36: "mainline" },
    // New to the store: the restore deletes it rather than leaving an orphan.
    "tag_2-37-1": null,
  });
});

test("the first publish against an empty store restores to an empty store", () => {
  assert.deepEqual(
    previousItems({}, { "line_2-37": { id: "2.37" }, mainline: "2.37", support: {} }),
    {
      "line_2-37": null,
      mainline: null,
      support: null,
    },
  );
});
