import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_MAX_DISPATCH } from "./reconcile.mjs";

const workflows = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.github/workflows",
);
const publish = readFileSync(path.join(workflows, "publish-version.yml"), "utf8");
const reconcile = readFileSync(path.join(workflows, "reconcile-versions.yml"), "utf8");
const republish = readFileSync(path.join(workflows, "republish-lines.yml"), "utf8");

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

test("the reconciler's scheduled and manual caps match the script's default", () => {
  assert.ok(reconcile.includes(`github.event_name == 'schedule' && '${DEFAULT_MAX_DISPATCH}' ||`));
  assert.match(
    reconcile,
    new RegExp(`max_dispatch:\\n(?: {8}.*\\n)*? {8}default: ${DEFAULT_MAX_DISPATCH}\\n`),
  );
});

test("engine republishes go to one republish-lines run that names the site and the refs", () => {
  const dispatches = [...reconcile.matchAll(/gh workflow run (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(dispatches, ["publish-version.yml", "republish-lines.yml"]);
  assert.ok(
    reconcile.includes(
      'gh workflow run republish-lines.yml -R "$GITHUB_REPOSITORY" -f refs="$refs" -f site="$SITE"',
    ),
  );
  assert.match(republish, /^ {6}refs:\n {8}description:/m);
  assert.match(republish, /ONLY: \$\{\{ inputs\.refs \}\}/);
  assert.match(republish, /node apps\/docs\/scripts\/publish\/republish-refs\.mjs/);
});

test("the reconciler runs once a day", () => {
  const crons = [...reconcile.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(crons.length, 1);
  const [minute, hour, ...rest] = crons[0].split(" ");
  assert.match(minute, /^\d+$/);
  assert.match(hour, /^\d+$/);
  assert.deepEqual(rest, ["*", "*", "*"]);
});
