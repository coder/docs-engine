import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { parseManifestItems } from "./items.js";
import { parseVersionSegment, storedVersionSegment, versionSegment } from "./version-segment.js";

const manifest = parseManifestItems(fixtureItems);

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

test("storedVersionSegment is the @<id> segment the archives are stored under today", () => {
  assert.equal(storedVersionSegment("2.38"), "@2.38");
  assert.equal(storedVersionSegment("2.38.1"), "@2.38.1");
  assert.equal(storedVersionSegment("main"), "@main");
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
