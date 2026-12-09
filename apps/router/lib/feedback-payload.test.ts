import assert from "node:assert/strict";
import { test } from "node:test";
import { FeedbackPayloadError, parseFeedbackPayload } from "./feedback-payload.js";

const valid = {
  kind: "page",
  opinion: "not-great",
  message: "The helm values table is missing CODER_OIDC_SCOPES.",
  page: { version: "2.36", path: "/admin/users/" },
  submission: "k3j9x2m1",
  follows: null,
  hp: "",
  elapsedMs: 4200,
  widget: 1,
};

function reasonOf(body: unknown): string {
  try {
    parseFeedbackPayload(body);
  } catch (error) {
    assert.ok(error instanceof FeedbackPayloadError);
    return error.reason;
  }
  return "accepted";
}

const withMessage = (message: string) => ({ ...valid, message });
const withPage = (page: Partial<typeof valid.page>) => ({
  ...valid,
  page: { ...valid.page, ...page },
});

test("accepts the spec's example payload", () => {
  const parsed = parseFeedbackPayload(valid);
  assert.equal(parsed.opinion, "not-great");
  assert.equal(parsed.message, valid.message);
  assert.equal(parsed.page.path, "/admin/users/");
  assert.equal(parsed.follows, null);
});

test("rejects an unknown top-level field", () => {
  assert.match(reasonOf({ ...valid, extra: 1 }), /unknown field/);
});

test("rejects a non-object body", () => {
  assert.notEqual(reasonOf("nope"), "accepted");
  assert.notEqual(reasonOf(null), "accepted");
});

test("rejects an opinion outside the four ratings", () => {
  assert.notEqual(reasonOf({ ...valid, opinion: "meh" }), "accepted");
});

test("accepts an empty message with a rating", () => {
  assert.equal(reasonOf(withMessage("")), "accepted");
});

test("bounds the message at 2,000 characters", () => {
  assert.equal(reasonOf(withMessage("a".repeat(2000))), "accepted");
  assert.notEqual(reasonOf(withMessage("a".repeat(2001))), "accepted");
});

test("accepts a Japanese message", () => {
  assert.equal(
    reasonOf(withMessage("表の説明が足りません。ここを直してください。ありがとう。")),
    "accepted",
  );
});

test("rejects a message that is mostly not letters or digits", () => {
  assert.notEqual(reasonOf(withMessage("😀😀😀😀😀")), "accepted");
});

test("allows three URLs and rejects four", () => {
  const url = "see https://example.com/a";
  assert.equal(reasonOf(withMessage(`${url} ${url} ${url}`)), "accepted");
  assert.notEqual(reasonOf(withMessage(`${url} ${url} ${url} ${url}`)), "accepted");
});

test("rejects a message that is only a URL", () => {
  assert.notEqual(reasonOf(withMessage("https://example.com/page")), "accepted");
});

test("strips control characters and keeps newline and tab", () => {
  const parsed = parseFeedbackPayload(withMessage("a\u0000b‮c\nd\te"));
  assert.equal(parsed.message, "abc\nd\te");
});

test("normalises the message to NFC", () => {
  const parsed = parseFeedbackPayload(withMessage("café is wrong"));
  assert.equal(parsed.message, "café is wrong");
});

test("accepts line, tag and main versions", () => {
  assert.equal(reasonOf(withPage({ version: "2.36" })), "accepted");
  assert.equal(reasonOf(withPage({ version: "2.36.1" })), "accepted");
  assert.equal(reasonOf(withPage({ version: "main" })), "accepted");
});

test("rejects other version spellings", () => {
  for (const version of ["v2.36", "2", "2.36.1.1", "latest", "@main", ""]) {
    assert.notEqual(reasonOf(withPage({ version })), "accepted", version);
  }
});

test("accepts the root path", () => {
  assert.equal(reasonOf(withPage({ path: "/" })), "accepted");
});

test("rejects unsafe or oversized paths", () => {
  const paths = [
    "/a//b/",
    "/a/../b/",
    "/a/%2f/b/",
    "/a/%2F/b/",
    "/a\\b/",
    "admin/users/",
    `/${"a".repeat(512)}`,
  ];
  for (const path of paths) {
    assert.notEqual(reasonOf(withPage({ path })), "accepted", path);
  }
});

test("accepts only widget schema version 1", () => {
  assert.notEqual(reasonOf({ ...valid, widget: 2 }), "accepted");
});

test("requires a submission id of 6 to 32 lowercase letters and digits", () => {
  assert.equal(reasonOf({ ...valid, submission: "abc123" }), "accepted");
  assert.notEqual(reasonOf({ ...valid, submission: "abc12" }), "accepted");
  assert.notEqual(reasonOf({ ...valid, submission: "ABC12345" }), "accepted");
  assert.notEqual(reasonOf({ ...valid, submission: "a".repeat(33) }), "accepted");
});

test("follows is null or a submission id", () => {
  assert.equal(reasonOf({ ...valid, follows: "k3j9x2m1" }), "accepted");
  assert.notEqual(reasonOf({ ...valid, follows: "no" }), "accepted");
});

test("requires a non-negative elapsedMs and a string hp", () => {
  assert.notEqual(reasonOf({ ...valid, elapsedMs: -1 }), "accepted");
  assert.notEqual(reasonOf({ ...valid, hp: 5 }), "accepted");
});

test("accepts realistic nested slugs with case, underscores and dots", () => {
  for (const path of [
    "/admin/users/oidc-auth/",
    "/about/contributing/CODE_OF_CONDUCT/",
    "/install/esr-2.24-2.29-upgrade/",
  ]) {
    assert.equal(reasonOf(withPage({ path })), "accepted", path);
  }
});

test("rejects page paths outside the slug alphabet with the unsafe path reason", () => {
  const paths = [
    "/a b/",
    "/a\nb/",
    "/a`b/",
    "/a?b/",
    "/a#b/",
    "/a[b]/",
    "/a(b)/",
    "/a<b>/",
    "/a*b/",
    "/a‮b/",
    "/café/",
  ];
  for (const path of paths) {
    assert.equal(reasonOf(withPage({ path })), "page.path: unsafe path", JSON.stringify(path));
  }
});

test("names the field in the reason for a bad opinion, widget or submission", () => {
  assert.match(reasonOf({ ...valid, opinion: "meh" }), /^opinion:/);
  assert.match(reasonOf({ ...valid, widget: 2 }), /^widget:/);
  assert.match(reasonOf({ ...valid, submission: "abc12" }), /^submission:/);
});
