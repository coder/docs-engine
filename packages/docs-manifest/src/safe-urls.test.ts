import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalFeedbackPath } from "./safe-urls.js";

test("canonicalFeedbackPath ends a page path with a slash and leaves a root or slashed path alone", () => {
  assert.equal(canonicalFeedbackPath("/admin/users"), "/admin/users/");
  assert.equal(canonicalFeedbackPath("/admin/users/"), "/admin/users/");
  assert.equal(canonicalFeedbackPath("/"), "/");
  assert.equal(canonicalFeedbackPath(""), "/");
});
