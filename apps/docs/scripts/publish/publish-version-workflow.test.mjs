import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflows = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.github/workflows",
);
const publish = readFileSync(path.join(workflows, "publish-version.yml"), "utf8");
const reconcile = readFileSync(path.join(workflows, "reconcile-versions.yml"), "utf8");

const SITE = "${{ inputs.site || vars.DOCS_PUBLISH_SITE || 'beta' }}";
const REF = "${{ inputs.ref }}";

const concurrency = () => {
  const block = publish.match(/^concurrency:\n((?: {2}.*\n)+)/m);
  assert.ok(block, "publish-version.yml has a workflow-level concurrency block");
  return block[1];
};

test("runs of one ref to one site queue instead of cancelling each other", () => {
  const block = concurrency();
  assert.match(block, /^ {2}cancel-in-progress: false$/m);
  assert.ok(block.includes(`group: publish-${SITE}-${REF}\n`));
});

test("the run name carries the concurrency group's site and ref, as the reconciler reads it", () => {
  assert.ok(publish.includes(`run-name: Publish ${REF} (${SITE})\n`));
  assert.ok(reconcile.includes('"Publish $ref ($SITE)"'));
});

test("a queued run resolves its commit when the build job runs, not at dispatch", () => {
  const inputs = [...publish.matchAll(/^ {6}([a-z_]+):\n {8}description:/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(inputs)].toSorted(), [
    "force",
    "fresh_build_id",
    "ref",
    "runner",
    "site",
  ]);
  const resolve = publish.match(
    /- name: Resolve the ref to a commit\n((?: {8}.*\n| *\n)+?) {6}- name:/,
  );
  assert.ok(resolve, "the build job has a resolve step");
  assert.match(resolve[1], /git ls-remote "https:\/\/github\.com\/\$CONTENT_REPOSITORY\.git"/);
  assert.match(publish, /ref: \$\{\{ steps\.resolve\.outputs\.sha \}\}/);
});

test("the reconciler runs once a day", () => {
  const crons = [...reconcile.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(crons.length, 1);
  const [minute, hour, ...rest] = crons[0].split(" ");
  assert.match(minute, /^\d+$/);
  assert.match(hour, /^\d+$/);
  assert.deepEqual(rest, ["*", "*", "*"]);
});
