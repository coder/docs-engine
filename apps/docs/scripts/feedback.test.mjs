import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { feedbackPagePath, feedbackUrls } from "../lib/feedback.ts";

test("a build without DOCS_FEEDBACK has no feedback URLs, so no row, button or slot", () => {
  assert.equal(feedbackUrls({}, "/docs"), undefined);
  assert.equal(feedbackUrls({ DOCS_FEEDBACK: "0" }, "/docs"), undefined);
  assert.equal(feedbackUrls({ DOCS_ANALYTICS: "1" }, "/docs"), undefined);
});

test("a flagged build reads versions.json and posts to the API under the base path", () => {
  assert.deepEqual(feedbackUrls({ DOCS_FEEDBACK: "1" }, "/docs"), {
    versionsUrl: "/docs/versions.json",
    endpoint: "/docs/api/feedback",
  });
});

test("a flagged build served from the root has root-relative URLs with no double slash", () => {
  assert.deepEqual(feedbackUrls({ DOCS_FEEDBACK: "true" }, ""), {
    versionsUrl: "/versions.json",
    endpoint: "/api/feedback",
  });
});

test("the page path has a leading and a trailing slash, and the root page is a lone slash", () => {
  assert.equal(feedbackPagePath([]), "/");
  assert.equal(feedbackPagePath(["admin", "users"]), "/admin/users/");
});

test("turbo.json passes DOCS_FEEDBACK to the docs build", async () => {
  const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  assert.ok(config.tasks["@coder/docs-site#build"].env.includes("DOCS_FEEDBACK"));
});
