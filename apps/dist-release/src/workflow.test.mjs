import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../.github/workflows/release-dist.yml",
  ),
  "utf8",
);

test("the release workflow never deletes or edits a release or tag", () => {
  for (const banned of [
    /gh release (delete|edit|upload)/,
    /-X\s*(DELETE|PATCH)/i,
    /--method\s*(DELETE|PATCH)/i,
    /deleteRelease|updateRelease|git push .*--delete|git tag -d/,
  ]) {
    assert.doesNotMatch(workflow, banned);
  }
});

test("publishing is bound to the docs-dist environment and builds with --release", () => {
  assert.match(workflow, /environment:\s*docs-dist/);
  assert.match(
    workflow,
    /cli\.mjs build --tag "\$\{\{ github\.ref_name \}\}" --out [^\n]* --release/,
  );
});
