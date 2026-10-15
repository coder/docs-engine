import assert from "node:assert/strict";
import test from "node:test";
import { parseReleaseTag } from "./tag.mjs";

test("a release tag yields its version", () => {
  assert.equal(parseReleaseTag("v0.1.0"), "0.1.0");
  assert.equal(parseReleaseTag("v12.0.34"), "12.0.34");
  assert.equal(parseReleaseTag("v10.0.0"), "10.0.0");
});

test("anything else is refused", () => {
  for (const tag of [
    "0.1.0",
    "v0.1",
    "v0.1.0-rc.1",
    "v01.0.0x",
    "v01.0.0",
    "v0.01.0",
    "v0.0.01",
    "refs/tags/v0.1.0",
    "",
    "v0.1.0 ",
  ]) {
    assert.throws(() => parseReleaseTag(tag), /release tag/, tag);
  }
});
