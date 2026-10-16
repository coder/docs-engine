import assert from "node:assert/strict";
import { test } from "node:test";
import { CANONICAL_LAYOUT, parseManifestItems } from "@coder/docs-manifest";
import { buildPublishItems } from "./items.mjs";
import { planPublish } from "./plan.mjs";
import { archivePrefix } from "./upload.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
];
const sha = "22f4284f8fa67bc3af6fc38e0079616d39128566";
const engine = "abcdefabcdefabcdefabcdefabcdefabcdefabcd";
const store = "https://abc123.private.blob.vercel-storage.com";
const publishedAt = "2026-09-05T10:00:00Z";

test("archivePrefix is versions/<id>/<sha>", () => {
  assert.equal(archivePrefix({ id: "2.36", sha }), `versions/2.36/${sha}`);
  assert.throws(() => archivePrefix({ id: "2.36", sha: "short" }), /sha/);
});

test("a line writes its item with the prefixed deployment, engine, and the support matrix", () => {
  const plan = planPublish("release/2.36", versions);
  const deployment = `${store}/${archivePrefix({ id: plan.id, sha })}`;
  const items = buildPublishItems({ plan, sha, engine, deployment, publishedAt });
  assert.deepEqual(Object.keys(items).toSorted(), ["line_2-36", "support"]);
  assert.deepEqual(items["line_2-36"], {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha,
    engine,
    deployment,
    publishedAt,
    layout: CANONICAL_LAYOUT,
  });
  assert.equal(parseManifestItems(items).lines.get("2.36")?.deployment, deployment);
});

test("every kind records the canonical storage layout its build was laid out in", () => {
  const manifest = parseManifestItems({
    ...buildPublishItems({
      plan: planPublish("v2.36.4", versions),
      sha,
      engine,
      deployment: `${store}/versions/2.36.4/${sha}`,
      publishedAt,
    }),
    ...buildPublishItems({
      plan: planPublish("main", versions),
      sha,
      engine,
      deployment: `${store}/versions/main/${sha}`,
      publishedAt,
    }),
  });
  assert.equal(manifest.tags.get("2.36.4")?.layout, CANONICAL_LAYOUT);
  assert.equal(manifest.dev?.layout, CANONICAL_LAYOUT);
});

test("the mainline line also writes mainline; a tag carries release metadata; main writes dev_main", () => {
  const root = buildPublishItems({
    plan: planPublish("release/2.37", versions),
    sha,
    engine,
    deployment: `${store}/versions/2.37/${sha}`,
    publishedAt,
  });
  assert.equal(root.mainline, "2.37");
  const tag = buildPublishItems({
    plan: planPublish("v2.36.4", versions),
    sha,
    engine,
    deployment: `${store}/versions/2.36.4/${sha}`,
    publishedAt,
    release: {
      releasedAt: "2026-08-28T17:02:11Z",
      releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
    },
  });
  assert.equal(tag["tag_2-36-4"].releaseUrl, "https://github.com/coder/coder/releases/tag/v2.36.4");
  const dev = buildPublishItems({
    plan: planPublish("main", versions),
    sha,
    engine,
    deployment: `${store}/versions/main/${sha}`,
    publishedAt,
  });
  assert.deepEqual(dev.dev_main, {
    id: "main",
    ref: "main",
    sha,
    engine,
    deployment: `${store}/versions/main/${sha}`,
    publishedAt,
    layout: CANONICAL_LAYOUT,
  });
});

test("a deployment with a trailing slash is rejected before the write", () => {
  assert.throws(
    () =>
      buildPublishItems({
        plan: planPublish("main", versions),
        sha,
        engine,
        deployment: `${store}/versions/main/${sha}/`,
        publishedAt,
      }),
    /deployment/,
  );
});
