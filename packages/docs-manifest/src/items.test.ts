import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BANNER_KEY,
  DEV_KEY,
  FEEDBACK_KEY,
  MAINLINE_KEY,
  ManifestParseError,
  SUPPORT_KEY,
  bannerItemSchema,
  emptyManifest,
  lineKey,
  parseBannerItem,
  parseFeedbackItem,
  parseManifestItems,
  tagItemSchema,
  tagKey,
} from "./items.js";
import { fixtureItems, withLayout } from "./test-fixtures.js";
import { CANONICAL_LAYOUT } from "./version-segment.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";

test("keys encode ids with hyphens and only legal characters", () => {
  assert.equal(lineKey("2.37"), "line_2-37");
  assert.equal(tagKey("2.36.4"), "tag_2-36-4");
  assert.equal(DEV_KEY, "dev_main");
  assert.throws(() => lineKey("release/2.37"), /line id/);
  assert.throws(() => tagKey("2.36"), /tag id/);
});

test("parses every item kind into the manifest", () => {
  const manifest = parseManifestItems(fixtureItems);
  assert.deepEqual([...manifest.lines.keys()], ["2.37", "2.36"]);
  assert.equal(manifest.lines.get("2.36")?.ref, "release/2.36");
  assert.equal(manifest.tags.get("2.36.4")?.line, "2.36");
  assert.equal(manifest.dev?.deployment, DEPLOYMENT);
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual(manifest.support, { "2.37": "mainline", "2.36": "stable" });
});

test("ignores unknown keys and keeps unknown fields (additive schema)", () => {
  const manifest = parseManifestItems({
    ...fixtureItems,
    someFutureKey: { anything: true },
    [lineKey("2.35")]: {
      id: "2.35",
      label: "v2.35",
      ref: "release/2.35",
      sha: SHA,
      deployment: DEPLOYMENT,
      publishedAt: "2026-09-04T10:19:00Z",
      futureField: "kept",
    },
  });
  assert.equal(manifest.lines.size, 3);
  assert.equal((manifest.lines.get("2.35") as Record<string, unknown>).futureField, "kept");
});

test("rejects an item whose id disagrees with its key", () => {
  assert.throws(
    () =>
      parseManifestItems({ [lineKey("2.37")]: { ...(fixtureItems[lineKey("2.36")] as object) } }),
    (error: unknown) => error instanceof ManifestParseError && /line_2-37/.test(error.message),
  );
});

test("rejects a deployment that is not https", () => {
  const http = { ...(fixtureItems[lineKey("2.37")] as object), deployment: "http://example.com" };
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: http }), ManifestParseError);
});

test("rejects a malformed sha, id, or timestamp", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  assert.throws(
    () => parseManifestItems({ [lineKey("2.37")]: { ...base, sha: "abc" } }),
    ManifestParseError,
  );
  assert.throws(
    () => parseManifestItems({ [lineKey("2.37")]: { ...base, publishedAt: "yesterday" } }),
    ManifestParseError,
  );
  assert.throws(() => parseManifestItems({ [MAINLINE_KEY]: "v2.37" }), ManifestParseError);
  assert.throws(
    () => parseManifestItems({ [SUPPORT_KEY]: { "2.37": "gold" } }),
    ManifestParseError,
  );
});

test("an empty store parses to an empty manifest", () => {
  assert.deepEqual(parseManifestItems({}), emptyManifest());
});

test("a deployment may carry a path prefix, but no trailing slash, query, or fragment", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  const prefixed =
    "https://store.private.blob.vercel-storage.com/versions/2.37/22f4284f8fa67bc3af6fc38e0079616d39128566";
  assert.equal(
    parseManifestItems({ [lineKey("2.37")]: { ...base, deployment: prefixed } }).lines.get("2.37")
      ?.deployment,
    prefixed,
  );
  for (const bad of [
    `${prefixed}/`,
    `${prefixed}?x=1`,
    `${prefixed}#f`,
    "https://store.private.blob.vercel-storage.com/versions//x",
  ]) {
    assert.throws(
      () => parseManifestItems({ [lineKey("2.37")]: { ...base, deployment: bad } }),
      ManifestParseError,
      bad,
    );
  }
});

test("items may record the engine commit that built them", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  const engine = "abcdefabcdefabcdefabcdefabcdefabcdefabcd";
  assert.equal(
    parseManifestItems({ [lineKey("2.37")]: { ...base, engine } }).lines.get("2.37")?.engine,
    engine,
  );
  assert.throws(
    () => parseManifestItems({ [lineKey("2.37")]: { ...base, engine: "short" } }),
    ManifestParseError,
  );
});

const banner = {
  enabled: true,
  legacyBase: "https://coder.com/docs",
  betaBase: "https://coder.com/beta-docs",
  message: "You are reading the beta documentation.",
};

test("bannerItemSchema accepts the documented item and additive fields", () => {
  assert.equal(bannerItemSchema.safeParse(banner).success, true);
  assert.equal(bannerItemSchema.safeParse({ ...banner, later: 1 }).success, true);
  assert.equal(
    bannerItemSchema.safeParse({
      enabled: false,
      legacyBase: banner.legacyBase,
      betaBase: banner.betaBase,
    }).success,
    true,
  );
});

test("bannerItemSchema rejects unsafe or malformed bases and an oversized message", () => {
  for (const bad of [
    { ...banner, legacyBase: "http://coder.com/docs" },
    { ...banner, legacyBase: "https://coder.com/docs/" },
    { ...banner, legacyBase: "https://coder.com" },
    { ...banner, betaBase: "https://coder.com/beta-docs?x=1" },
    { ...banner, betaBase: "https://coder.com/beta-docs#top" },
    { ...banner, message: "x".repeat(201) },
    { ...banner, message: "" },
    { legacyBase: banner.legacyBase, betaBase: banner.betaBase },
    // `new URL` hides all four of these: whitespace is trimmed, and a bare
    // trailing delimiter or an empty segment parses without complaint.
    { ...banner, legacyBase: " https://coder.com/docs" },
    { ...banner, legacyBase: "https://coder.com/docs?" },
    { ...banner, legacyBase: "https://coder.com/docs#" },
    { ...banner, legacyBase: "https://coder.com//docs" },
    { ...banner, betaBase: "https://coder.com/beta-docs " },
    { ...banner, legacyBase: "https://evil.example/docs" },
    { ...banner, betaBase: "https://evil.example/beta-docs" },
    { ...banner, legacyBase: "https://coder.com.evil.example/docs" },
    { ...banner, legacyBase: "https://user@coder.com/docs" },
    { ...banner, betaBase: "https://coder.com:8443/beta-docs" },
    { ...banner, betaBase: "https://coder.com:443/beta-docs" },
    { ...banner, legacyBase: "https://Coder.com/docs" },
  ]) {
    assert.equal(bannerItemSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("parseManifestItems reads the banner item and leaves it undefined when absent", () => {
  assert.equal(parseManifestItems({}).banner, undefined);
  assert.equal(emptyManifest().banner, undefined);
  const manifest = parseManifestItems({ [BANNER_KEY]: banner, unrelated: { anything: true } });
  assert.deepEqual(manifest.banner, banner);
});

test("a malformed banner is dropped, not thrown, and leaves the rest of the manifest intact", () => {
  const manifest = parseManifestItems({
    ...fixtureItems,
    [BANNER_KEY]: { enabled: "false" },
  });
  assert.equal(manifest.banner, undefined);
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual([...manifest.lines.keys()], ["2.37", "2.36"]);
  // Not a version item: a bad banner must never fail the parse, because the
  // router turns a parse failure into a 503 for every documentation path.
  assert.doesNotThrow(() => parseManifestItems({ [BANNER_KEY]: { enabled: "yes" } }));
  assert.equal(parseManifestItems({ [BANNER_KEY]: "nope" }).banner, undefined);
});

test("parseBannerItem stays strict for producers", () => {
  assert.deepEqual(parseBannerItem(banner), banner);
  assert.throws(() => parseBannerItem({ enabled: "false" }), ManifestParseError);
  assert.throws(
    () => parseBannerItem({ ...banner, legacyBase: " https://coder.com/docs" }),
    ManifestParseError,
  );
});

const feedback = { enabled: true, muted: ["/v2.36/admin/users/"], message: "Paused." };

test("parseManifestItems reads the feedback item and leaves it undefined when absent", () => {
  assert.equal(parseManifestItems({}).feedback, undefined);
  assert.equal(emptyManifest().feedback, undefined);
  assert.deepEqual(parseManifestItems({ [FEEDBACK_KEY]: feedback }).feedback, feedback);
});

test("a malformed feedback item is dropped, not thrown", () => {
  assert.doesNotThrow(() => parseManifestItems({ [FEEDBACK_KEY]: { enabled: "yes" } }));
  assert.equal(parseManifestItems({ [FEEDBACK_KEY]: { enabled: "yes" } }).feedback, undefined);
  assert.equal(parseManifestItems({ [FEEDBACK_KEY]: "nope" }).feedback, undefined);
  assert.equal(
    parseManifestItems({ ...fixtureItems, [FEEDBACK_KEY]: { enabled: "yes" } }).mainline,
    "2.37",
  );
});

test("parseFeedbackItem is strict about muted paths and message length", () => {
  assert.deepEqual(parseFeedbackItem(feedback), feedback);
  assert.throws(() => parseFeedbackItem({ enabled: "yes" }), ManifestParseError);
  for (const muted of [
    "/v2.36/../x",
    "//x",
    "x",
    "/a\\b",
    "/a/%2e%2e/b",
    "/a/./b",
    `/${"x".repeat(512)}`,
  ]) {
    assert.throws(
      () => parseFeedbackItem({ enabled: true, muted: [muted] }),
      ManifestParseError,
      muted,
    );
  }
  assert.throws(
    () => parseFeedbackItem({ enabled: true, muted: [], message: "x".repeat(201) }),
    ManifestParseError,
  );
});

test("a version entry may record the canonical storage layout, and a missing one is the legacy layout", () => {
  const manifest = parseManifestItems(withLayout(CANONICAL_LAYOUT));
  assert.equal(manifest.lines.get("2.36")?.layout, CANONICAL_LAYOUT);
  assert.equal(manifest.tags.get("2.36.4")?.layout, CANONICAL_LAYOUT);
  assert.equal(manifest.dev?.layout, CANONICAL_LAYOUT);
  assert.equal(parseManifestItems(fixtureItems).lines.get("2.36")?.layout, undefined);
});

test("an unknown storage layout fails the parse rather than being routed as legacy", () => {
  assert.throws(() => parseManifestItems(withLayout("sideways")), ManifestParseError);
});

const tag = fixtureItems[tagKey("2.36.4")] as Record<string, unknown>;

test("a tag's releaseUrl must be on github.com, spelled exactly", () => {
  assert.equal(tagItemSchema.safeParse(tag).success, true);
  for (const releaseUrl of [
    "https://evil.example/coder/coder/releases/tag/v2.36.4",
    "https://github.com.evil.example/coder/coder/releases/tag/v2.36.4",
    "https://user@github.com/coder/coder/releases/tag/v2.36.4",
    "https://github.com:8443/coder/coder/releases/tag/v2.36.4",
    "https://github.com:443/coder/coder/releases/tag/v2.36.4",
    "https://GitHub.com/coder/coder/releases/tag/v2.36.4",
  ]) {
    assert.equal(tagItemSchema.safeParse({ ...tag, releaseUrl }).success, false, releaseUrl);
  }
});

test("a value that is not a URL at all is a parse failure naming the key, never a TypeError", () => {
  for (const field of ["releaseUrl", "deployment"]) {
    assert.equal(tagItemSchema.safeParse({ ...tag, [field]: "not a url" }).success, false, field);
    assert.throws(
      () =>
        parseManifestItems({
          ...fixtureItems,
          [tagKey("2.36.4")]: { ...tag, [field]: "not a url" },
        }),
      (error) => error instanceof ManifestParseError && /tag_2-36-4/.test(error.message),
      field,
    );
  }
});

const badLine = { ...(fixtureItems[lineKey("2.36")] as Record<string, unknown>), sha: "not-a-sha" };

test("with onInvalidItem, one malformed item is reported and skipped and the rest still parse", () => {
  const skipped: string[] = [];
  const manifest = parseManifestItems(
    { ...fixtureItems, [lineKey("2.36")]: badLine },
    { onInvalidItem: (key) => skipped.push(key) },
  );
  assert.deepEqual(skipped, [lineKey("2.36")]);
  assert.equal(manifest.lines.has("2.36"), false);
  assert.equal(manifest.lines.has("2.37"), true);
  assert.equal(manifest.mainline, "2.37");
});

test("with onInvalidItem, an item stored under another item's key is skipped", () => {
  const skipped: string[] = [];
  const manifest = parseManifestItems(
    { ...fixtureItems, [lineKey("2.36")]: fixtureItems[lineKey("2.37")] },
    { onInvalidItem: (key) => skipped.push(key) },
  );
  assert.deepEqual(skipped, [lineKey("2.36")]);
  assert.equal(manifest.lines.has("2.36"), false);
});

test("with a previous manifest, a malformed item keeps its last good value", () => {
  const previous = parseManifestItems(fixtureItems);
  const manifest = parseManifestItems(
    { ...fixtureItems, [lineKey("2.36")]: badLine, [MAINLINE_KEY]: 7, [SUPPORT_KEY]: [] },
    { onInvalidItem: () => {}, previous },
  );
  assert.deepEqual(manifest.lines.get("2.36"), previous.lines.get("2.36"));
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual(manifest.support, previous.support);
});

test("without onInvalidItem, as writers and publishers parse, a malformed item still throws", () => {
  assert.throws(
    () => parseManifestItems({ ...fixtureItems, [lineKey("2.36")]: badLine }),
    /line_2-36/,
  );
});

test("with onInvalidItem, the keys dropped for want of a last good value are reported on the manifest", () => {
  const previous = parseManifestItems(fixtureItems);
  const items = { ...fixtureItems, [lineKey("2.36")]: badLine, [tagKey("2.36.4")]: { id: 1 } };
  const cold = parseManifestItems(items, { onInvalidItem: () => {} });
  assert.deepEqual([...cold.degraded], [lineKey("2.36"), tagKey("2.36.4")]);
  const warm = parseManifestItems(items, { onInvalidItem: () => {}, previous });
  assert.deepEqual([...warm.degraded], []);
  assert.deepEqual([...parseManifestItems(fixtureItems).degraded], []);
});
