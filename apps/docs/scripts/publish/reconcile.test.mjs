import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { CODE_SERVER_PIN_FILE } from "./code-server-pin.mjs";
import {
  classifyDrift,
  codeServerDrift,
  codeServerNote,
  dispatchPlan,
  engineRepublishes,
  engineTouchesOutput,
  floorFromSupport,
  isClean,
  MAINLINE_OUTPUT_PATHS,
  parseLsRemote,
} from "./reconcile.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const E1 = "1".repeat(40);
const E2 = "2".repeat(40);
const store = "https://abc123.private.blob.vercel-storage.com";
const item = (id, sha, extra = {}) => ({
  id,
  label: `v${id}`,
  ref: `release/${id}`,
  sha,
  engine: E1,
  deployment: `${store}/versions/${id}/${sha}`,
  publishedAt: "2026-09-05T00:00:00Z",
  ...extra,
});

test("parseLsRemote splits heads and tags, dereferencing annotated tags", () => {
  const refs = parseLsRemote(
    [
      `${A}\trefs/heads/main`,
      `${B}\trefs/heads/release/2.36`,
      `${C}\trefs/tags/v2.36.4`,
      `${A}\trefs/tags/v2.36.4^{}`,
      `${B}\trefs/tags/v2.37.0-rc.1`,
    ].join("\n"),
  );
  assert.deepEqual(refs, { heads: { main: A, "release/2.36": B }, tags: { "v2.36.4": A } });
});

test("parseLsRemote skips lines whose first field is not a sha", () => {
  const refs = parseLsRemote(
    [
      "From https://github.com/coder/coder",
      `${A}\trefs/heads/main`,
      "../../evil\trefs/heads/release/2.36",
      `${B.toUpperCase()}\trefs/heads/release/2.35`,
      "deadbeef\trefs/tags/v2.36.4",
      `${C}\trefs/tags/v2.37.0`,
    ].join("\n"),
  );
  assert.deepEqual(refs, { heads: { main: A }, tags: { "v2.37.0": C } });
});

test("behind lines, missing refs, moved tags, orphans, and engine drift are classified", () => {
  const manifest = {
    "line_2-36": item("2.36", A),
    "line_2-35": item("2.35", A, { engine: E2 }),
    "line_2-30": item("2.30", A),
    "tag_2-36-4": {
      id: "2.36.4",
      line: "2.36",
      ref: "v2.36.4",
      sha: A,
      engine: E2,
      deployment: `${store}/versions/2.36.4/${A}`,
      publishedAt: "2026-09-05T00:00:00Z",
    },
    dev_main: {
      id: "main",
      ref: "main",
      sha: A,
      engine: E1,
      deployment: `${store}/versions/main/${A}`,
      publishedAt: "2026-09-05T00:00:00Z",
    },
    mainline: "2.36",
    support: { 2.36: "mainline" },
  };
  const refs = {
    heads: { main: B, "release/2.36": A, "release/2.35": A, "release/2.37": B, "release/2.8": A },
    tags: { "v2.36.4": B, "v2.36.3": C, "v2.8.0": A },
  };
  const report = classifyDrift({ refs, manifest, floor: "2.9", engine: E1 });
  assert.deepEqual(report.publish.toSorted(), ["main", "release/2.37", "v2.36.3"]);
  assert.deepEqual(report.movedTags, [{ ref: "v2.36.4", manifestSha: A, githubSha: B }]);
  assert.deepEqual(report.orphans, ["release/2.30"]);
  assert.deepEqual(report.engineDrift, [{ id: "2.35", engine: E2 }]);
});

const refsFor = (headSha) => ({ heads: { "release/2.36": headSha }, tags: {} });

test("content ids decide whether a moved line is actually behind", () => {
  const manifest = { "line_2-36": item("2.36", A), mainline: "2.36" };

  // Same sha: never behind, with or without content ids.
  assert.deepEqual(classifyDrift({ refs: refsFor(A), manifest, floor: "2.9" }).publish, []);

  // Different sha, same content id: the docs didn't change, so not behind.
  const sameContent = { [A]: "hash-1", [B]: "hash-1" };
  assert.deepEqual(
    classifyDrift({ refs: refsFor(B), manifest, floor: "2.9", contentIds: sameContent }).publish,
    [],
  );

  // Different sha, different content id: the docs did change, so behind.
  const diffContent = { [A]: "hash-1", [B]: "hash-2" };
  assert.deepEqual(
    classifyDrift({ refs: refsFor(B), manifest, floor: "2.9", contentIds: diffContent }).publish,
    ["release/2.36"],
  );

  // Different sha, no content ids at all: fall back to the sha comparison.
  assert.deepEqual(classifyDrift({ refs: refsFor(B), manifest, floor: "2.9" }).publish, [
    "release/2.36",
  ]);

  // Different sha, content id known for only one side: fall back too.
  assert.deepEqual(
    classifyDrift({ refs: refsFor(B), manifest, floor: "2.9", contentIds: { [A]: "hash-1" } })
      .publish,
    ["release/2.36"],
  );

  // A line missing from the manifest entirely is always behind, content ids or not.
  assert.deepEqual(
    classifyDrift({
      refs: refsFor(B),
      manifest: { mainline: "2.36" },
      floor: "2.9",
      contentIds: diffContent,
    }).publish,
    ["release/2.36"],
  );
});

test("a clean archive produces an empty report", () => {
  const manifest = {
    "line_2-36": item("2.36", A),
    dev_main: {
      id: "main",
      ref: "main",
      sha: A,
      engine: E1,
      deployment: `${store}/versions/main/${A}`,
      publishedAt: "2026-09-05T00:00:00Z",
    },
    mainline: "2.36",
  };
  const report = classifyDrift({
    refs: { heads: { main: A, "release/2.36": A }, tags: {} },
    manifest,
    floor: "2.9",
    engine: E1,
  });
  assert.deepEqual(report, {
    floor: "2.9",
    publish: [],
    movedTags: [],
    orphans: [],
    engineDrift: [],
  });
});

test("the floor is the oldest supported line, numerically, or undefined without a matrix", () => {
  assert.equal(floorFromSupport({ 2.36: "mainline", 2.29: "esr", 2.35: "stable" }), "2.29");
  // "2.9" is older than "2.10": numeric, not lexicographic.
  assert.equal(floorFromSupport({ "2.10": "stable", 2.9: "security" }), "2.9");
  assert.equal(floorFromSupport({}), undefined);
  assert.equal(floorFromSupport(undefined), undefined);
});

test("a dispatch plan publishes main and lines before tags, newest first, capped per run", () => {
  const publish = [
    "v2.9.0",
    "release/2.9",
    "v2.36.4",
    "main",
    "release/2.36",
    "v2.10.1",
    "release/2.10",
  ];
  const { dispatch, deferred } = dispatchPlan(publish, 4);
  assert.deepEqual(dispatch, ["main", "release/2.36", "release/2.10", "release/2.9"]);
  assert.deepEqual(deferred, ["v2.36.4", "v2.10.1", "v2.9.0"]);
  // No cap (or a non-positive one) dispatches everything, still ordered.
  assert.deepEqual(dispatchPlan(publish, 0).deferred, []);
  assert.deepEqual(dispatchPlan(publish, Number.NaN).dispatch.length, publish.length);
  assert.deepEqual(dispatchPlan([], 4), { dispatch: [], deferred: [] });
  // A ref of a shape the plan does not know is neither dropped nor sorted
  // among the versions: it goes last, and nothing goes missing.
  const odd = dispatchPlan(["vNext", "release/2.36", "hotfix/x", "main"], 2);
  assert.deepEqual(odd.dispatch, ["main", "release/2.36"]);
  assert.deepEqual(odd.deferred, ["vNext", "hotfix/x"]);
  assert.equal(odd.dispatch.length + odd.deferred.length, 4);
});

const engineManifest = () => ({
  "line_2-37": item("2.37", A),
  "line_2-36": item("2.36", A),
  "line_2-35": item("2.35", A),
  "line_2-30": item("2.30", A),
  "tag_2-36-4": {
    id: "2.36.4",
    line: "2.36",
    ref: "v2.36.4",
    sha: A,
    engine: E1,
    deployment: `${store}/versions/2.36.4/${A}`,
    publishedAt: "2026-09-05T00:00:00Z",
  },
  dev_main: {
    id: "main",
    ref: "main",
    sha: A,
    engine: E1,
    deployment: `${store}/versions/main/${A}`,
    publishedAt: "2026-09-05T00:00:00Z",
  },
  mainline: "2.36",
});
const engineRefs = {
  heads: { main: A, "release/2.37": A, "release/2.36": A, "release/2.35": A, "release/2.30": A },
  tags: { "v2.36.4": A },
};

test("an engine change republishes main and every supported line, never a tag", () => {
  const manifest = engineManifest();
  const republish = engineRepublishes({ refs: engineRefs, manifest, floor: "2.35", engine: E2 });
  assert.deepEqual(republish.toSorted(), ["main", "release/2.35", "release/2.36", "release/2.37"]);
  // Content drift is untouched by it: nothing moved on GitHub.
  assert.deepEqual(
    classifyDrift({ refs: engineRefs, manifest, floor: "2.35", engine: E2 }).publish,
    [],
  );
});

test("engine drift is only drift when the engine diff touches built output", () => {
  const manifest = engineManifest();
  manifest["line_2-35"] = item("2.35", A, { engine: C });
  const touches = (from) => from === C;
  assert.deepEqual(
    engineRepublishes({
      refs: engineRefs,
      manifest,
      floor: "2.35",
      engine: E2,
      engineTouchesOutput: touches,
    }),
    ["release/2.35"],
  );
  // An engine sha the check cannot resolve counts as changed.
  assert.deepEqual(
    engineRepublishes({
      refs: engineRefs,
      manifest,
      floor: "2.35",
      engine: E2,
      engineTouchesOutput: () => undefined,
    }).toSorted(),
    ["main", "release/2.35", "release/2.36", "release/2.37"],
  );
});

test("engine republishes skip current, content-drifted, orphaned, and unrecorded versions", () => {
  const manifest = engineManifest();
  manifest["line_2-37"] = item("2.37", A, { engine: E2 });
  const { engine: _unrecorded, ...legacy } = item("2.35", A);
  manifest["line_2-35"] = legacy;
  const { "release/2.30": _orphan, ...heads } = engineRefs.heads;
  const refs = { heads, tags: engineRefs.tags };
  assert.deepEqual(
    engineRepublishes({ refs, manifest, floor: "2.9", engine: E2, publish: ["main"] }),
    ["release/2.36"],
  );
  assert.deepEqual(engineRepublishes({ refs, manifest, floor: "2.9" }), []);
});

test("the dispatch plan puts main and the mainline first and engine republishes after content drift", () => {
  const publish = ["v2.37.1", "release/2.35"];
  const engine = ["release/2.37", "release/2.36", "release/2.34", "main"];
  const plan = dispatchPlan(publish, 4, { engine, mainline: "2.36" });
  assert.deepEqual(plan.dispatch, ["main", "release/2.36", "release/2.35", "v2.37.1"]);
  assert.deepEqual(plan.deferred, ["release/2.37", "release/2.34"]);
  // The cap holds however much engine drift there is.
  assert.deepEqual(dispatchPlan([], 2, { engine, mainline: "2.36" }).dispatch, [
    "main",
    "release/2.36",
  ]);
  // Content drift on the mainline also goes first.
  assert.deepEqual(
    dispatchPlan(["release/2.37", "release/2.36"], 1, { mainline: "2.36" }).dispatch,
    ["release/2.36"],
  );
});

function engineRepo() {
  const repo = mkdtempSync(join(tmpdir(), "reconcile-engine-"));
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  const commit = (path, content = `${path}\n`) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", path);
    return git("rev-parse", "HEAD");
  };
  return { repo, commit, remove: () => rmSync(repo, { recursive: true, force: true }) };
}

test("engineTouchesOutput ignores docs, workflows, READMEs, and tests", () => {
  const { repo, commit, remove } = engineRepo();
  try {
    const base = commit("README.md");
    const noise = [
      "docs/guide.md",
      ".github/workflows/x.yml",
      "packages/docs-ui/README.md",
      "packages/docs-ui/src/a.test.ts",
      "packages/docs-next/test/setup.mjs",
      "apps/docs/fixtures/docs/index.md",
      "apps/docs/scripts/stitch-parity.e2e.mjs",
    ].reduce((_, path) => commit(path), base);
    assert.equal(engineTouchesOutput(base, noise, repo), false);
    const css = commit("packages/docs-theme/src/theme.css");
    assert.equal(engineTouchesOutput(noise, css, repo), true);
    assert.equal(engineTouchesOutput(css, commit("pnpm-lock.yaml"), repo), true);
    assert.equal(engineTouchesOutput("f".repeat(40), css, repo), undefined);
  } finally {
    remove();
  }
});

test("a change to only the code-server pin republishes only the mainline", () => {
  const { repo, commit, remove } = engineRepo();
  try {
    const base = commit(CODE_SERVER_PIN_FILE, `{"ref":"${A}"}\n`);
    const bump = commit(CODE_SERVER_PIN_FILE, `{"ref":"${B}"}\n`);
    assert.equal(engineTouchesOutput(base, bump, repo), false);
    assert.equal(engineTouchesOutput(base, bump, repo, MAINLINE_OUTPUT_PATHS), true);

    const manifest = Object.fromEntries(
      Object.entries(engineManifest()).map(([key, value]) => [
        key,
        value?.engine ? { ...value, engine: base } : value,
      ]),
    );
    const republish = engineRepublishes({
      refs: engineRefs,
      manifest,
      floor: "2.35",
      engine: bump,
      engineTouchesOutput: (sha, paths) => engineTouchesOutput(sha, bump, repo, paths),
    });
    assert.deepEqual(republish, ["release/2.36"]);
    assert.deepEqual(dispatchPlan([], 4, { engine: republish, mainline: "2.36" }).dispatch, [
      "release/2.36",
    ]);
  } finally {
    remove();
  }
});

const pin = { repo: "coder/code-server", ref: A };
const codeServerMain = (sha) => parseLsRemote(`${sha}\trefs/heads/main\r\n`);
const cleanReport = { publish: [], engineRepublish: [], movedTags: [], orphans: [] };

test("the code-server pin is up to date while its docs tree matches code-server main", () => {
  assert.equal(codeServerDrift({ pin, refs: codeServerMain(A) }).behind, false);
  // main moved on commits that left docs/ alone.
  const drift = codeServerDrift({
    pin,
    refs: codeServerMain(B),
    contentIds: { [A]: "hash-1", [B]: "hash-1" },
  });
  assert.deepEqual(drift, { repo: "coder/code-server", pin: A, main: B, behind: false });
  assert.equal(codeServerNote(drift), "");
  assert.equal(isClean({ ...cleanReport, codeServer: drift }), true);
});

test("the code-server pin is behind once main's docs tree differs, and that keeps the report open", () => {
  const drift = codeServerDrift({
    pin,
    refs: codeServerMain(B),
    contentIds: { [A]: "hash-1", [B]: "hash-2" },
  });
  assert.equal(drift.behind, true);
  // Without content ids, a moved main counts as behind.
  assert.equal(codeServerDrift({ pin, refs: codeServerMain(B) }).behind, true);
  assert.equal(isClean({ ...cleanReport, codeServer: drift }), false);
  const note = codeServerNote(drift);
  for (const part of [A, B, CODE_SERVER_PIN_FILE]) assert.ok(note.includes(part), part);
  assert.ok(!note.includes("\n"), "the note is one GITHUB_OUTPUT line");
});

test("a code-server repository with no main branch fails the comparison instead of passing it", () => {
  assert.throws(() => codeServerDrift({ pin, refs: { heads: {}, tags: {} } }), /no main branch/);
});
