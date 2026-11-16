import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("Vercel never builds the docs site from Git, on any branch", () => {
  // A branch's own vercel.json decides whether it builds, so every branch must be off here.
  assert.deepEqual(config.git?.deploymentEnabled, { "**": false });
});
