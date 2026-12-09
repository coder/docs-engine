import assert from "node:assert/strict";
import { test } from "node:test";
import { POST, dynamic } from "./route.js";

test("the route is rendered per request", () => {
  assert.equal(dynamic, "force-dynamic");
});

test("POST reaches the feedback handler, which answers 503 while Linear is unconfigured", async () => {
  const response = await POST(new Request("https://coder.com/api/feedback", { method: "POST" }));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
