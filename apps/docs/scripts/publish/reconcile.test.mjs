import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyDrift, parseLsRemote } from "./reconcile.mjs";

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
    support: { "2.36": "mainline" },
  };
  const refs = {
    heads: { main: B, "release/2.36": A, "release/2.35": A, "release/2.37": B, "release/2.8": A },
    tags: { "v2.36.4": B, "v2.36.3": C, "v2.8.0": A },
  };
  const report = classifyDrift({ refs, manifest, floor: "2.9", engine: E1 });
  assert.deepEqual(report.publish.sort(), ["main", "release/2.37", "v2.36.3"]);
  assert.deepEqual(report.movedTags, [{ ref: "v2.36.4", manifestSha: A, githubSha: B }]);
  assert.deepEqual(report.orphans, ["release/2.30"]);
  assert.deepEqual(report.engineDrift, [{ id: "2.35", engine: E2 }]);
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
  assert.deepEqual(report, { publish: [], movedTags: [], orphans: [], engineDrift: [] });
});
