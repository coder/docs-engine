import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems, withLayout } from "./test-fixtures.js";
import { parseManifestItems } from "./items.js";
import {
  CANONICAL_LAYOUT,
  compareVersionIdsDesc,
  isLineAtLeast,
  isSupportStatus,
  isVersionShapedSegment,
  oldFormsServed,
  parseVersionSegment,
  storedVersionSegment,
  versionSegment,
  versionUrlPrefix,
} from "./version-segment.js";

const manifest = parseManifestItems(fixtureItems);

test("compareVersionIdsDesc orders version ids newest first, numerically", () => {
  const ids = ["2.9", "2.37", "2.36.4", "2.10", "2.36", "10.0", "2.36.10"].toSorted(
    compareVersionIdsDesc,
  );
  assert.deepEqual(ids, ["10.0", "2.37", "2.36.10", "2.36.4", "2.36", "2.10", "2.9"]);
});

test("isSupportStatus accepts the three statuses and nothing else", () => {
  for (const status of ["development", "supported", "unsupported"]) {
    assert.equal(isSupportStatus(status), true);
  }
  for (const value of ["", "Supported", "deprecated", undefined, null, 1]) {
    assert.equal(isSupportStatus(value), false);
  }
});

test("versionSegment gives v for a line, @v for a tag, and @main for main", () => {
  assert.equal(versionSegment("2.38"), "v2.38");
  assert.equal(versionSegment("2.38.1"), "@v2.38.1");
  assert.equal(versionSegment("main"), "@main");
});

test("versionSegment refuses anything that is not a version id", () => {
  for (const id of ["", "v2.38", "2", "2.38.1.0", "latest", "2.x", "../2.38"]) {
    assert.throws(() => versionSegment(id), /not a version id/, `accepted ${JSON.stringify(id)}`);
  }
});

test("storedVersionSegment is @<id> for an entry with no recorded layout", () => {
  assert.equal(storedVersionSegment("2.38"), "@2.38");
  assert.equal(storedVersionSegment("2.38.1"), "@2.38.1");
  assert.equal(storedVersionSegment("main"), "@main");
});

test("storedVersionSegment is the canonical segment for an entry that records the canonical layout", () => {
  assert.equal(storedVersionSegment("2.38", CANONICAL_LAYOUT), "v2.38");
  assert.equal(storedVersionSegment("2.38.1", CANONICAL_LAYOUT), "@v2.38.1");
  assert.equal(storedVersionSegment("main", CANONICAL_LAYOUT), "@main");
  assert.throws(() => storedVersionSegment("../2.38", CANONICAL_LAYOUT), /not a version id/);
});

test("versionUrlPrefix is the canonical segment for a version id and @<id> for any other build id", () => {
  assert.equal(versionUrlPrefix("2.38"), "v2.38");
  assert.equal(versionUrlPrefix("2.38.1"), "@v2.38.1");
  assert.equal(versionUrlPrefix("main"), "@main");
  assert.equal(versionUrlPrefix("nick/preview"), "@nick/preview");
});

test("isVersionShapedSegment is true of any @ segment and any v<major>.<minor> segment", () => {
  for (const segment of ["@2.38", "@v2.38.1", "@main", "@anything", "v2.38", "v0.1"]) {
    assert.equal(isVersionShapedSegment(segment), true, segment);
  }
  for (const segment of ["", "admin", "v2", "v2.38.1", "vmain", "V2.38"]) {
    assert.equal(isVersionShapedSegment(segment), false, segment);
  }
});

test("the old beta forms are served while any entry has no recorded layout, and not after", () => {
  assert.equal(oldFormsServed(manifest), true);
  assert.equal(oldFormsServed(parseManifestItems(withLayout(CANONICAL_LAYOUT))), false);
  const tagLeft = parseManifestItems(
    withLayout(CANONICAL_LAYOUT, (key) => !key.startsWith("tag_")),
  );
  assert.equal(oldFormsServed(tagLeft), true);
});

test("the canonical forms parse as canonical", () => {
  assert.deepEqual(parseVersionSegment("v2.36", manifest), {
    version: { kind: "line", id: "2.36" },
    canonical: true,
  });
  assert.deepEqual(parseVersionSegment("@v2.36.4", manifest), {
    version: { kind: "tag", id: "2.36.4" },
    canonical: true,
  });
  assert.deepEqual(parseVersionSegment("@main", manifest), {
    version: { kind: "dev", id: "main" },
    canonical: true,
  });
  assert.deepEqual(parseVersionSegment("v2.37", manifest)?.version, { kind: "line", id: "2.37" });
  assert.equal(parseVersionSegment("v2.37", manifest)?.canonical, true);
});

test("the classic-only @v<line> and @release/<line> forms are not beta versions", () => {
  assert.equal(parseVersionSegment("@v2.36", manifest), null);
  assert.equal(parseVersionSegment("@v2.37", manifest), null);
  assert.equal(parseVersionSegment("@release/2.36", manifest), null);
});

test("beta's old @<id> forms are recognised as not canonical", () => {
  assert.deepEqual(parseVersionSegment("@2.36", manifest), {
    version: { kind: "line", id: "2.36" },
    canonical: false,
  });
  assert.deepEqual(parseVersionSegment("@2.36.4", manifest), {
    version: { kind: "tag", id: "2.36.4" },
    canonical: false,
  });
  assert.deepEqual(parseVersionSegment("@2.37", manifest), {
    version: { kind: "line", id: "2.37" },
    canonical: false,
  });
});

test("an unknown version in any form parses to null", () => {
  for (const segment of [
    "v2.99",
    "@v2.99.1",
    "@v2.99",
    "@2.99",
    "@2.99.1",
    "@release/2.99",
    // A tag id is only ever a tag, and a line id only ever a line.
    "v2.36.4",
    "@v2.36.4.0",
    "@release/2.36.4",
    "@vmain",
    "vmain",
    "@release/main",
  ]) {
    assert.equal(parseVersionSegment(segment, manifest), null, segment);
  }
});

test("a segment that only resembles a version parses to null", () => {
  for (const segment of [
    "",
    "@",
    "v",
    "admin",
    "V2.36",
    "v2.36x",
    "xv2.36",
    "v2..36",
    "v2.36/..",
    "@v2.36.4\u0000",
    "@v2.36.4/..",
    "@release/../2.36",
    "@release/2.36/..",
    "@release//2.36",
    " v2.36",
    "v2.36 ",
    "@MAIN",
  ]) {
    assert.equal(parseVersionSegment(segment, manifest), null, JSON.stringify(segment));
  }
});

test("isLineAtLeast compares a line or tag's minor line with a floor line, and main is newest", () => {
  assert.equal(isLineAtLeast("2.24", "2.24"), true);
  assert.equal(isLineAtLeast("2.38", "2.24"), true);
  assert.equal(isLineAtLeast("2.39", "2.24"), true);
  assert.equal(isLineAtLeast("2.24.3", "2.24"), true);
  assert.equal(isLineAtLeast("2.23", "2.24"), false);
  assert.equal(isLineAtLeast("2.23.9", "2.24"), false);
  assert.equal(isLineAtLeast("2.9", "2.24"), false, "minors compare as numbers, not text");
  assert.equal(isLineAtLeast("3.0", "2.24"), true);
  assert.equal(isLineAtLeast("main", "2.24"), true);
  assert.equal(isLineAtLeast("10.0", "2.24"), true);
  assert.equal(isLineAtLeast("2.100.1", "2.24"), true);
  assert.equal(isLineAtLeast("0.1", "0.2"), false);
  assert.equal(isLineAtLeast("0.2", "0.2"), true);
  assert.throws(() => isLineAtLeast("2.24", "main"), /not a line id/);
  assert.throws(() => isLineAtLeast("v2.24", "2.24"), /not a version id/);
});
