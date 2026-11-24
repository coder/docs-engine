import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLISHED_PACKAGES, RELEASE_REPO } from "./config.mjs";
import { parseReleaseTag } from "./tag.mjs";

const workflow = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../.github/workflows/release-dist.yml",
  ),
  "utf8",
);
const header = workflow.slice(0, workflow.indexOf("\njobs:"));
const build = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  publish:"));
const publish = workflow.slice(workflow.indexOf("\n  publish:"));
const jobPermissions = (job) => job.match(/^ {4}permissions:\n((?: {6}\S.*\n)+)/m)?.[1];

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
  assert.match(workflow, /cli\.mjs build --tag "\$TAG" --out [^\n]* --release/);
});

test("no run script interpolates a github context expression", () => {
  const lines = workflow.split("\n");
  const scripts = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) continue;
    scripts.push(m[2]);
    if (/^[|>]/.test(m[2])) {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() && lines[j].search(/\S/) <= m[1].length) break;
        scripts.push(lines[j]);
      }
    }
  }
  assert.ok(scripts.length > 3, "the scan found the run scripts");
  for (const line of scripts) assert.doesNotMatch(line, /\$\{\{\s*github\./);
});

test("the release build restores no cache and keeps no checkout credentials", () => {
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

test("the release runs only on a pushed v* tag, never on a branch or pull request", () => {
  assert.match(header, /^on:\n {2}push:\n {4}tags: \["v\*"\]\n(?:\n|\S)/m);
  assert.doesNotMatch(
    header,
    /branches|pull_request|workflow_dispatch|workflow_call|workflow_run|schedule|repository_dispatch/,
  );
});

test("only the publish job can write, and the workflow grants nothing by default", () => {
  assert.match(header, /^permissions: \{\}$/m);
  assert.equal(jobPermissions(build), "      contents: read\n");
  assert.equal(
    jobPermissions(publish),
    "      contents: write\n      id-token: write\n      attestations: write\n",
  );
  assert.equal(workflow.match(/contents: write/g)?.length, 1);
});

test("the build runs only in the release repository", () => {
  assert.match(build, new RegExp(`^ {4}if: github\\.repository == '${RELEASE_REPO}'$`, "m"));
});

test("the publish job releases on this repository with the job's own token", () => {
  assert.doesNotMatch(workflow, /secrets\.|create-github-app-token|DIST_APP|docs-engine-dist/);
  assert.match(publish, /^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  const repos = [...publish.matchAll(/--repo (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(repos, [RELEASE_REPO, RELEASE_REPO]);
  assert.match(publish, /gh release create "\$TAG" assets\/\* --repo \S+ --verify-tag/);
});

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

test("the asset check compares the downloaded set, the listed set and the files on disk", () => {
  assert.ok(publish.includes("find . -mindepth 1 -printf '%P\\n' | LC_ALL=C sort"));
  assert.ok(publish.includes('[ "$actual" = "$expected" ]'));
  assert.ok(publish.includes("listed=$(sed -E 's/^[0-9a-f]{64}  //' SHA256SUMS | LC_ALL=C sort)"));
  assert.ok(publish.includes('expected_tarballs=$(grep -vx SHA256SUMS <<<"$expected")'));
  assert.ok(publish.includes('[ "$listed" = "$expected_tarballs" ]'));
  const sums = publish.indexOf("sha256sum --strict -c SHA256SUMS");
  assert.ok(publish.indexOf('[ "$listed" = "$expected_tarballs" ]') < sums);
});

test("releases are serialised per tag without cancelling a run in progress", () => {
  assert.match(
    workflow,
    /^concurrency:\n {2}group: release-dist-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false$/m,
  );
});

test("the artifact actions share a major version", () => {
  const major = (name) => workflow.match(new RegExp(`actions/${name}@[0-9a-f]{40} # v(\\d+)`))?.[1];
  assert.ok(major("upload-artifact"));
  assert.equal(major("download-artifact"), major("upload-artifact"));
});

test("gitleaks scans every built file, not only the unpacked tarballs", () => {
  assert.match(build, /gitleaks dir [^\n]*"\$RUNNER_TEMP\/dist-out"/);
});

test("the workflow's tag check accepts what parseReleaseTag accepts", () => {
  const check = workflow.match(/^\s*(\[\[ "\$TAG" =~ \S+ \]\])/m)?.[1];
  assert.ok(check, "the workflow checks the tag's shape");
  for (const tag of [
    "v0.1.0",
    "v10.0.34",
    "v01.0.0",
    "v0.01.0",
    "v0.0.01",
    "v0.1",
    "v0.1.0-rc.1",
  ]) {
    const { status } = spawnSync("bash", ["-c", check], { env: { ...process.env, TAG: tag } });
    let parsed = true;
    try {
      parseReleaseTag(tag);
    } catch {
      parsed = false;
    }
    assert.equal(status === 0, parsed, tag);
  }
});
