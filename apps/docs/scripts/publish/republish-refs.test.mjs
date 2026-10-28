import assert from "node:assert/strict";
import { test } from "node:test";
import { republishRefs } from "./republish-refs.mjs";

const items = {
  mainline: "2.38",
  "line_2-38": { id: "2.38" },
  "line_2-37": { id: "2.37" },
  dev_main: { id: "main" },
  "tag_2-38-3": { id: "2.38.3" },
};

test("every line and main, and the tags only when asked", () => {
  assert.deepEqual(republishRefs(items), ["release/2.38", "release/2.37", "main"]);
  assert.deepEqual(republishRefs(items, { tags: true }), [
    "release/2.38",
    "release/2.37",
    "main",
    "v2.38.3",
  ]);
});

test("a refs list narrows the run to those refs, in its own order", () => {
  assert.deepEqual(republishRefs(items, { only: "main release/2.37" }), ["main", "release/2.37"]);
  assert.deepEqual(republishRefs(items, { only: "release/2.38,main" }), ["release/2.38", "main"]);
  assert.deepEqual(republishRefs(items, { only: "  " }), ["release/2.38", "release/2.37", "main"]);
});

test("a listed ref the manifest does not hold is left out, a tag included unless tags is on", () => {
  assert.deepEqual(republishRefs(items, { only: "release/2.10 main v2.38.3" }), ["main"]);
  assert.deepEqual(republishRefs(items, { only: "v2.38.3", tags: true }), ["v2.38.3"]);
});

test("a listed ref that is not main, release/X.Y or vX.Y.Z is refused", () => {
  assert.throws(() => republishRefs(items, { only: "main feature/x" }), /feature\/x/);
  assert.throws(() => republishRefs(items, { only: "release/2.38;id" }), /release\/2\.38;id/);
});
