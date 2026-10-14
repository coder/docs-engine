import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLISHED_PACKAGES } from "./config.mjs";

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

test("the release build restores no cache and keeps no checkout credentials", () => {
  const build = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  publish:"));
  assert.ok(build.length > 0);
  assert.doesNotMatch(build, /actions\/cache/);
  assert.doesNotMatch(build, /\.github\/actions\/setup/);
  assert.doesNotMatch(build, /^\s*cache:/m);
  assert.match(build, /persist-credentials:\s*false/);
});

test("no step fetches without credentials after the checkout drops them", () => {
  assert.match(workflow, /persist-credentials:\s*false/);
  assert.doesNotMatch(workflow, /git fetch/);
});

const publish = workflow.slice(workflow.indexOf("\n  publish:"));

test("the publish job runs no repository code", () => {
  assert.ok(publish.length > 1);
  assert.match(publish, /^ {4}needs: build$/m);
  assert.doesNotMatch(publish, /actions\/checkout/);
  assert.doesNotMatch(publish, /uses:\s*\.\//);
});

test("the publish job checks the exact asset set and the sums before attesting", () => {
  const packages = PUBLISHED_PACKAGES.map((p) => p.replace(/^docs-/, "")).join(",");
  const setCheck = publish.indexOf(`coder-docs-{${packages}}-"$v".tgz`);
  const sumsCheck = publish.indexOf("sha256sum --strict -c SHA256SUMS");
  const attest = publish.indexOf("actions/attest-build-provenance");
  assert.ok(setCheck > 0, "the expected set names every published package");
  assert.ok(publish.includes('"coder-docs-builder-$v.tgz"'));
  assert.ok(setCheck < sumsCheck && sumsCheck < attest);
});

test("gitleaks scans every built file, not only the unpacked tarballs", () => {
  const build = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  publish:"));
  assert.match(build, /gitleaks dir [^\n]*"\$RUNNER_TEMP\/dist-out"/);
});
