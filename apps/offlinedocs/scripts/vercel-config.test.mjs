import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("Vercel never builds the offline export from Git, on any branch", () => {
  // Vercel reads this from each branch's own vercel.json, so this pins our branches; project settings stop a hostile one.
  assert.deepEqual(config.git?.deploymentEnabled, { "**": false });
});
