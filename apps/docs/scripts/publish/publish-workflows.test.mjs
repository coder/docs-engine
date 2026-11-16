import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_MAX_DISPATCH } from "./reconcile.mjs";
import { SCOPES } from "./republish-refs.mjs";

const workflows = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.github/workflows",
);
const publish = readFileSync(path.join(workflows, "publish-version.yml"), "utf8");
const reconcile = readFileSync(path.join(workflows, "reconcile-versions.yml"), "utf8");
const republish = readFileSync(path.join(workflows, "republish-lines.yml"), "utf8");

const SITE = "${{ inputs.site || vars.DOCS_PUBLISH_SITE || 'docs' }}";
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

test("the reconciler starts only publishes, never an engine republish", () => {
  const dispatches = [...reconcile.matchAll(/gh workflow run (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(dispatches, ["publish-version.yml"]);
  assert.ok(!reconcile.includes("republish="));
});

test("the reconciler holds a missing tag until its release is published", () => {
  assert.match(reconcile, /select\(\.draft == false and \.prerelease == false\) \| \.tag_name'/);
  assert.match(reconcile, /--released "\$RUNNER_TEMP\/released\.txt"/);
});

const SCOPE =
  "${{ github.event_name == 'push' && 'supported' || github.event_name == 'schedule' && 'unsupported' || inputs.scope }}";

test("an engine push to main republishes the supported lines, the weekly schedule the rest", () => {
  const push = republish.match(/^ {2}push:\n((?: {4}.*\n)+)/m);
  assert.ok(push, "republish-lines.yml runs on push");
  assert.match(push[1], /branches:\n {6}- main\n/);
  for (const glob of ["packages/**", "apps/docs/**", "pnpm-lock.yaml", "package.json"])
    assert.ok(push[1].includes(`- "${glob}"\n`), glob);
  const crons = [...republish.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(crons.length, 1);
  assert.match(crons[0], /^\d+ \d+ \* \* [0-6]$/);
  assert.ok(republish.includes(`  SCOPE: ${SCOPE}\n`));
});

test("the scope input offers exactly the scopes republish-refs.mjs knows, defaulting to all", () => {
  const input = republish.match(/^ {6}scope:\n((?: {8}.*\n)+)/m);
  assert.ok(input, "republish-lines.yml has a scope input");
  const options = [...input[1].matchAll(/^ {10}- (\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(options.toSorted(), SCOPES.toSorted());
  assert.match(input[1], /default: all\n/);
});

test("a burst of engine pushes leaves one republish running and the newest pending", () => {
  const block = republish.match(/^concurrency:\n((?: {2}.*\n)+)/m);
  assert.ok(block, "republish-lines.yml has a workflow-level concurrency block");
  assert.match(block[1], /^ {2}cancel-in-progress: false$/m);
  assert.ok(block[1].includes(`group: republish-lines-${SITE}-${SCOPE}\n`));
});

test("the reconciler runs twice a day, far enough apart that a deferred run is retried the same day", () => {
  const crons = [...reconcile.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(crons.length, 2);
  const hours = crons.map((cron) => {
    const [minute, hour, ...rest] = cron.split(" ");
    assert.match(minute, /^\d+$/);
    assert.match(hour, /^\d+$/);
    assert.deepEqual(rest, ["*", "*", "*"]);
    return Number(hour);
  });
  assert.ok(Math.abs(hours[0] - hours[1]) >= 4, `runs at ${hours.join(" and ")} UTC`);
});

test("the reconciler fails when coder/coder's release list comes back empty", () => {
  const step = reconcile.slice(reconcile.indexOf("List coder/coder's published releases"));
  const listing = step.indexOf('> "$RUNNER_TEMP/released.txt"');
  const guard = step.indexOf('[[ -s "$RUNNER_TEMP/released.txt" ]] || {');
  assert.ok(listing > 0 && guard > listing, "the empty check follows the listing");
  assert.match(step.slice(guard, step.indexOf("\n", guard)), /exit 1; }$/);
});
