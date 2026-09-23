import assert from "node:assert/strict";
import test from "node:test";

test("the router's config unsets NEXT_DEPLOYMENT_ID before Next reads it", async () => {
  process.env.NEXT_DEPLOYMENT_ID = "dpl_router_test";
  await import("./next.config");
  assert.equal(process.env.NEXT_DEPLOYMENT_ID, undefined);
});
