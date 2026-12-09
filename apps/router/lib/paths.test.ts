import assert from "node:assert/strict";
import { test } from "node:test";
import { routerOwnRoute } from "./paths.js";

test("/api/feedback is the feedback route with or without a trailing slash", () => {
  assert.equal(routerOwnRoute("/api/feedback"), "feedback");
  assert.equal(routerOwnRoute("/api/feedback/"), "feedback");
});

test("a path that only starts with the feedback route is not one", () => {
  assert.equal(routerOwnRoute("/api/feedbacks"), null);
  assert.equal(routerOwnRoute("/api/feedback/extra"), null);
});
