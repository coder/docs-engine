import assert from "node:assert/strict";
import test from "node:test";
import { isCodeTitle, stripCodeTitle } from "./code-title.js";

test("isCodeTitle matches a title wrapped in one pair of backticks", () => {
  assert.equal(isCodeTitle("`coder oauth2-provider dcr disable`"), true);
  assert.equal(isCodeTitle("`disable`"), true);
});

test("isCodeTitle rejects plain prose, partial backticks, and empty code", () => {
  assert.equal(isCodeTitle("disable"), false);
  assert.equal(isCodeTitle("`disable"), false);
  assert.equal(isCodeTitle("disable`"), false);
  assert.equal(isCodeTitle("``"), false);
  assert.equal(isCodeTitle("`a` and `b`"), false);
  assert.equal(isCodeTitle("prefix `code` suffix"), false);
});

test("stripCodeTitle removes the wrapping backticks of a code title", () => {
  assert.equal(
    stripCodeTitle("`coder oauth2-provider dcr disable`"),
    "coder oauth2-provider dcr disable",
  );
});

test("stripCodeTitle returns a non-code title unchanged", () => {
  assert.equal(stripCodeTitle("Administration"), "Administration");
  assert.equal(stripCodeTitle("`a` and `b`"), "`a` and `b`");
});
