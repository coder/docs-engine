import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { BANNER_KEY, FEEDBACK_KEY, lineKey, parseManifestItems, tagKey } from "./items.js";
import { assembleVersionsDocument, deriveSupportMatrix } from "./versions-document.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const NOW = new Date("2026-09-05T12:00:00Z");

function manifestWith(extra: Record<string, unknown> = {}) {
  return parseManifestItems({ ...fixtureItems, ...extra });
}

test("assembles lines with derived support, hotfixes, tags, and root", () => {
  const doc = assembleVersionsDocument(manifestWith(), NOW);
  assert.equal(doc.schemaVersion, 1);
  assert.equal(doc.generatedAt, "2026-09-05T12:00:00.000Z");
  assert.equal(doc.mainline, "2.37");
  assert.deepEqual(
    doc.lines.map((line) => line.id),
    ["2.37", "2.36"],
  );
  const mainline = doc.lines[0];
  assert.deepEqual(mainline, {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    channel: "mainline",
    support: "supported",
    hotfixes: null,
    tags: [],
    root: true,
  });
  const stable = doc.lines[1];
  assert.ok(stable);
  assert.equal(stable.channel, "stable");
  assert.equal(stable.support, "supported");
  assert.equal(stable.hotfixes, 4);
  assert.deepEqual(stable.tags, ["2.36.4"]);
  assert.equal(stable.root, false);
});

test("a line with tags outside the support matrix is unsupported; one with no tags is development", () => {
  const doc = assembleVersionsDocument(
    manifestWith({
      [lineKey("2.33")]: {
        id: "2.33",
        label: "v2.33",
        ref: "release/2.33",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:20:00Z",
      },
      [tagKey("2.33.12")]: {
        id: "2.33.12",
        line: "2.33",
        ref: "v2.33.12",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:21:00Z",
      },
      [lineKey("2.38")]: {
        id: "2.38",
        label: "v2.38",
        ref: "release/2.38",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:22:00Z",
      },
    }),
    NOW,
  );
  const byId = new Map(doc.lines.map((line) => [line.id, line]));
  assert.equal(byId.get("2.33")?.support, "unsupported");
  assert.equal(byId.get("2.33")?.hotfixes, 12);
  assert.equal(byId.get("2.33")?.channel, undefined);
  assert.equal(byId.get("2.38")?.support, "development");
  assert.equal(byId.get("2.38")?.hotfixes, null);
  assert.deepEqual(
    doc.lines.map((line) => line.id),
    ["2.38", "2.37", "2.36", "2.33"],
  );
});

test("lists every tag once, newest first, with release metadata and without deployment URLs", () => {
  const doc = assembleVersionsDocument(
    manifestWith({
      [tagKey("2.36.3")]: {
        id: "2.36.3",
        line: "2.36",
        ref: "v2.36.3",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:23:00Z",
      },
    }),
    NOW,
  );
  assert.deepEqual(
    doc.tags.map((tag) => tag.id),
    ["2.36.4", "2.36.3"],
  );
  assert.deepEqual(doc.tags[0], {
    id: "2.36.4",
    line: "2.36",
    ref: "v2.36.4",
    releasedAt: "2026-08-28T17:02:11Z",
    releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
    publishedAt: "2026-09-04T10:17:00Z",
  });
  assert.equal(JSON.stringify(doc).includes("vercel.app"), false);
});

test("carries the development section and tolerates an empty manifest", () => {
  const doc = assembleVersionsDocument(manifestWith(), NOW);
  assert.deepEqual(doc.development, { id: "main", label: "main", ref: "main" });
  const empty = assembleVersionsDocument(parseManifestItems({}), NOW);
  assert.deepEqual(empty, {
    schemaVersion: 1,
    generatedAt: "2026-09-05T12:00:00.000Z",
    mainline: null,
    lines: [],
    development: null,
    tags: [],
    banner: null,
    feedback: null,
  });
});

test("assembleVersionsDocument carries the banner item, or null when absent", () => {
  const generatedAt = new Date("2026-09-15T12:00:00Z");
  assert.equal(assembleVersionsDocument(parseManifestItems({}), generatedAt).banner, null);
  const withBanner = parseManifestItems({
    [BANNER_KEY]: {
      enabled: true,
      legacyBase: "https://coder.com/docs",
      betaBase: "https://coder.com/beta-docs",
    },
  });
  assert.deepEqual(assembleVersionsDocument(withBanner, generatedAt).banner, {
    enabled: true,
    legacyBase: "https://coder.com/docs",
    betaBase: "https://coder.com/beta-docs",
    message: null,
  });
});

test("assembleVersionsDocument carries the feedback item, or null when absent", () => {
  const generatedAt = new Date("2026-09-15T12:00:00Z");
  const empty = assembleVersionsDocument(parseManifestItems({}), generatedAt);
  assert.equal(empty.feedback, null);
  assert.equal(empty.schemaVersion, 1);
  const written = parseManifestItems({
    [FEEDBACK_KEY]: { enabled: true, muted: ["/v2.36/admin/users/"] },
  });
  assert.deepEqual(assembleVersionsDocument(written, generatedAt).feedback, {
    enabled: true,
    muted: ["/v2.36/admin/users/"],
    message: null,
  });
});

test("derives the support matrix from the version config's channels", () => {
  const matrix = deriveSupportMatrix([
    { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
    { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
    { id: "2.35", label: "v2.35", ref: "v2.35.7", channel: "security" },
    { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
    { id: "main", label: "main", ref: "main", channel: "development" },
  ]);
  assert.deepEqual(matrix, {
    "2.37": "mainline",
    "2.36": "stable",
    "2.35": "security",
    "2.29": "esr",
  });
});
