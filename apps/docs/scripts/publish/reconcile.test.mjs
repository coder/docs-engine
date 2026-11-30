import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyDrift,
  dispatchPlan,
  driftSummary,
  floorFromSupport,
  isClean,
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
    unreleased: [],
    movedTags: [],
    orphans: [],
    engineDrift: [],
  });
});

test("a missing tag waits for its published release when the released set is given", () => {
  const manifest = { "line_2-38": item("2.38", A), mainline: "2.38" };
  const refs = {
    heads: { "release/2.38": A },
    tags: { "v2.38.4": B, "v2.38.3": C },
  };
  const report = classifyDrift({ refs, manifest, floor: "2.9", released: new Set(["v2.38.3"]) });
  assert.deepEqual(report.publish, ["v2.38.3"]);
  assert.deepEqual(report.unreleased, ["v2.38.4"]);
  // Without the set, every missing tag publishes, as before.
  assert.deepEqual(classifyDrift({ refs, manifest, floor: "2.9" }).publish.toSorted(), [
    "v2.38.3",
    "v2.38.4",
  ]);
});

test("a release candidate's tag is never a publishable ref", () => {
  const sha = "d".repeat(40);
  const { tags } = parseLsRemote(
    `${sha}\trefs/tags/v2.39.0-rc.1\n${sha}\trefs/tags/v2.38.4\n${sha}\trefs/tags/v2.38.4-rc.0^{}\n`,
  );
  assert.deepEqual(tags, { "v2.38.4": sha });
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

test("the dispatch plan puts main and the mainline first", () => {
  const plan = dispatchPlan(["v2.37.1", "release/2.35", "release/2.36", "main"], 3, {
    mainline: "2.36",
  });
  assert.deepEqual(plan.dispatch, ["main", "release/2.36", "release/2.35"]);
  assert.deepEqual(plan.deferred, ["v2.37.1"]);
  assert.deepEqual(
    dispatchPlan(["release/2.37", "release/2.36"], 1, { mainline: "2.36" }).dispatch,
    ["release/2.36"],
  );
});

const cleanReport = { publish: [], movedTags: [], orphans: [] };

test("a code-server pin that is behind never keeps the drift report open", () => {
  assert.equal(isClean(cleanReport), true);
  assert.equal(isClean({ ...cleanReport, codeServer: { behind: true } }), true);
  for (const key of Object.keys(cleanReport)) {
    assert.equal(isClean({ ...cleanReport, [key]: ["x"] }), false, key);
  }
});

test("the drift summary names only the kinds of drift the report holds", () => {
  const publishOnly = driftSummary({ ...cleanReport, publish: ["main"] }, "docs");
  assert.ok(publishOnly.includes("`docs`"), publishOnly);
  assert.ok(
    publishOnly.includes("1 ref missing from the manifest or behind coder/coder"),
    publishOnly,
  );
  assert.ok(!publishOnly.includes("moved tag"), publishOnly);

  const all = driftSummary(
    {
      publish: ["main", "release/2.36"],
      movedTags: [{ tag: "v2.36.1" }],
      orphans: [{ key: "line_2_9" }, { key: "line_2_10" }],
    },
    "docs",
  );
  for (const part of [
    "2 refs missing from the manifest or behind coder/coder",
    "1 moved tag",
    "2 orphan manifest entries",
  ]) {
    assert.ok(all.includes(part), `${part} in ${all}`);
  }
  assert.ok(!all.includes("\n"), "the summary is one GITHUB_OUTPUT line");
});
