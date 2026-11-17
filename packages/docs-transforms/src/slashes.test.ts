import assert from "node:assert/strict";
import test from "node:test";

import { trimSlashes, trimTrailingSlashes } from "./slashes.js";

test("trimSlashes removes leading and trailing runs only", () => {
  assert.equal(trimSlashes("/code-server/"), "code-server");
  assert.equal(trimSlashes("///a//b///"), "a//b");
  assert.equal(trimSlashes("///"), "");
  assert.equal(trimSlashes(""), "");
  assert.equal(trimSlashes("a"), "a");
});

test("trimTrailingSlashes keeps leading slashes", () => {
  assert.equal(trimTrailingSlashes("/docs/code-server//"), "/docs/code-server");
  assert.equal(trimTrailingSlashes("https://coder.com/"), "https://coder.com");
  assert.equal(trimTrailingSlashes("/"), "");
});

test("trimSlashes stays linear on long slash runs", () => {
  const input = `${"/".repeat(200_000)}x${"/".repeat(200_000)}`;
  const start = performance.now();
  assert.equal(trimSlashes(input), "x");
  assert.ok(performance.now() - start < 200);
});
