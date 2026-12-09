import assert from "node:assert/strict";
import test from "node:test";
import { feedbackEnabled } from "./feedback.js";

test("feedbackEnabled is on only for DOCS_FEEDBACK=1 or true", () => {
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "1" }), true);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "true" }), true);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: " TRUE " }), true);
});

test("feedbackEnabled is off when unset, empty, or anything else", () => {
  assert.equal(feedbackEnabled({}), false);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "" }), false);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "0" }), false);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "false" }), false);
  assert.equal(feedbackEnabled({ DOCS_FEEDBACK: "yes" }), false);
  assert.equal(feedbackEnabled({ DOCS_ANALYTICS: "1" }), false);
});
