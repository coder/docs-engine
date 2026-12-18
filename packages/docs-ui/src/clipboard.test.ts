import assert from "node:assert/strict";
import test from "node:test";
import { refusalToFalse } from "./clipboard.js";

test("refusalToFalse resolves true once the write settles", async () => {
  assert.equal(await refusalToFalse(Promise.resolve()), true);
});

test("refusalToFalse resolves false when the browser refuses the write", async () => {
  const refusal = new DOMException("Document is not focused.", "NotAllowedError");
  assert.equal(await refusalToFalse(Promise.reject(refusal)), false);
});

test("refusalToFalse rejects with any other error", async () => {
  await assert.rejects(refusalToFalse(Promise.reject(new TypeError("clipboard exploded"))), {
    name: "TypeError",
    message: "clipboard exploded",
  });
  const abort = new DOMException("The operation was aborted.", "AbortError");
  await assert.rejects(refusalToFalse(Promise.reject(abort)), { name: "AbortError" });
});
