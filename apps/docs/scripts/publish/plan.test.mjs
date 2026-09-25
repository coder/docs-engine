import assert from "node:assert/strict";
import { test } from "node:test";
import { planPublish, previousMainline, publishEnv } from "./plan.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
  { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

test("a release branch is a line, the mainline line is root", () => {
  assert.deepEqual(planPublish("release/2.36", versions), {
    kind: "line",
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    root: false,
    mainline: "2.37",
    support: { 2.37: "mainline", 2.36: "stable", 2.29: "esr" },
    channel: "stable",
  });
  assert.equal(planPublish("release/2.37", versions).root, true);
  assert.equal(planPublish("release/2.38", versions).channel, undefined);
});

test("a tag is frozen and names its line; main is the dev section", () => {
  const tag = planPublish("v2.36.4", versions);
  assert.deepEqual([tag.kind, tag.id, tag.line, tag.root], ["tag", "2.36.4", "2.36", false]);
  const dev = planPublish("main", versions);
  assert.deepEqual([dev.kind, dev.id, dev.channel], ["dev", "main", "development"]);
});

test("anything else is rejected", () => {
  for (const ref of ["v2.36.4-rc.1", "release/2", "feature/x", "refs/heads/main", "2.36"]) {
    assert.throws(() => planPublish(ref, versions), /not a publishable ref/, ref);
  }
});

test("publishEnv renders the build environment", () => {
  assert.deepEqual(publishEnv(planPublish("release/2.37", versions)), {
    DOCS_VERSION_ID: "2.37",
    DOCS_VERSION_LABEL: "v2.37",
    DOCS_VERSION_REF: "release/2.37",
    DOCS_VERSION_CHANNEL: "mainline",
    DOCS_VERSION_ROOT: "1",
  });
  assert.equal(publishEnv(planPublish("v2.36.4", versions)).DOCS_VERSION_ROOT, undefined);
});

const sha = "a".repeat(40);
const line = (id) => ({
  id,
  label: `v${id}`,
  ref: `release/${id}`,
  sha,
  deployment: "https://x.private.blob.vercel-storage.com/versions/x/y",
  publishedAt: "2026-09-05T00:00:00Z",
});

test("previousMainline is the line the store recorded as mainline, when the mainline is actually moving", () => {
  // The store's mainline is still "2.36": publishing 2.37 as the new root
  // has not been written yet, so this is a real move.
  const items = {
    "line_2-37": line("2.37"),
    "line_2-36": line("2.36"),
    "line_2-29": line("2.29"),
    "line_2-20": line("2.20"),
    mainline: "2.36",
  };
  assert.equal(previousMainline(items, "2.37", versions), "2.36");
  assert.equal(
    previousMainline({ "line_2-37": line("2.37"), mainline: "2.37" }, "2.37", versions),
    undefined,
  );
});

test("the outgoing mainline is returned even after it leaves the support matrix", () => {
  // The GA that promotes 2.38 also drops 2.36 from the version config, so
  // "2.36" is no longer in the support matrix. It is still the line holding a
  // root-laid-out export under a prefix address, so it is still the line that
  // must be republished; filtering it out would strand it as a listed
  // version whose every page 404s.
  const promoted = [
    { id: "2.38", label: "v2.38", ref: "v2.38.0", channel: "mainline", latest: true },
    { id: "2.37", label: "v2.37", ref: "v2.37.2", channel: "stable" },
    { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
    { id: "main", label: "main", ref: "main", channel: "development" },
  ];
  const items = {
    "line_2-38": line("2.38"),
    "line_2-37": line("2.37"),
    "line_2-36": line("2.36"),
    mainline: "2.36",
  };
  assert.equal(previousMainline(items, "2.38", promoted), "2.36");
});

test("with no mainline recorded at all, previousMainline falls back to the highest other supported line", () => {
  // A partially populated archive: nothing recorded the answer, so the best
  // guess is the highest line the support matrix still names.
  const items = { "line_2-37": line("2.37"), "line_2-36": line("2.36"), "line_2-20": line("2.20") };
  assert.equal(previousMainline(items, "2.37", versions), "2.36");
  assert.equal(previousMainline({ "line_2-37": line("2.37") }, "2.37", versions), undefined);
});

test("previousMainline is undefined when the store's mainline already matches the new id — no move, nothing to republish", () => {
  // A routine republish of the line that is already mainline: even though
  // other supported lines exist, there is no move to react to.
  const items = {
    "line_2-37": line("2.37"),
    "line_2-36": line("2.36"),
    "line_2-29": line("2.29"),
    mainline: "2.37",
  };
  assert.equal(previousMainline(items, "2.37", versions), undefined);
});
