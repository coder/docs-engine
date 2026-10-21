import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  describeForLog,
  isSafeArtifactPath,
  parsePublishIndex,
  readPublishIndex,
} from "./publish-index.mjs";

const sha256 = "a".repeat(64);
const indexOf = (...paths) =>
  JSON.stringify({ version: 1, files: paths.map((path) => ({ path, sha256, bytes: 1 })) });

test("isSafeArtifactPath accepts the key shapes a real export produces", () => {
  for (const key of [
    "beta-docs/@main/index.html",
    "beta-docs/@2.36/_next/static/chunks/0cz1d0mv5g_q7.js",
    "beta-docs/@main/admin/__next.$oc$slug.__PAGE__.txt",
    "beta-docs/@main/images/Screenshot.PNG",
    "_redirects.json",
  ]) {
    assert.equal(isSafeArtifactPath(key), true, key);
  }
});

test("isSafeArtifactPath refuses control characters, separators tricks, and traversal", () => {
  for (const key of [
    "beta-docs/\n::error title=x::y\n::stop-commands::z/index.html",
    "beta-docs/a\rb",
    "beta-docs/a\u0000b",
    "beta-docs/a b/index.html",
    "beta-docs/a%2f..%2fb",
    "beta-docs/../x",
    "beta-docs/./x",
    "beta-docs\\x",
    "/beta-docs/x",
    "beta-docs//x",
    "beta-docs/x/",
    "beta-docs/é.html",
    "::error::x",
    "beta-docs/##[error]x",
    "beta-docs/a%0Ab",
    "beta-docs/a\u2028b",
    "beta-docs/a\u0005b",
    "",
    `beta-docs/${"a".repeat(1100)}`,
    undefined,
    42,
  ]) {
    assert.equal(isSafeArtifactPath(key), false, JSON.stringify(key));
  }
});

const WORKFLOW_COMMAND_OR_LINE_BREAK = /##\[|::|%|[\r\n\u0085\u2028\u2029]/;
const hostileTexts = [
  "##[add-mask]x",
  "##[error]x",
  "beta-docs/##[error title=Publish compromised]rotate the token",
  "::error::x",
  "a\n::error::x",
  "a\r\n##[stop-commands]t",
  "\u2028::x",
  "\u2029##[warning]x",
  "\u0085::x",
  "a%0A::error::x",
  "x\u001b[31m",
];

test("describeForLog never prints text the runner could read as a workflow command", () => {
  for (const hostile of hostileTexts) {
    assert.doesNotMatch(
      describeForLog(hostile),
      WORKFLOW_COMMAND_OR_LINE_BREAK,
      JSON.stringify(hostile),
    );
  }
  assert.equal(describeForLog("beta-docs/@main/a b.html"), '"beta-docs/@main/a?b.html"');
  assert.ok(describeForLog("a".repeat(500)).length < 120);
});

test("parsePublishIndex returns an index whose every path is safe", () => {
  const index = parsePublishIndex(indexOf("beta-docs/index.html", "beta-docs/a/index.html"));
  assert.deepEqual(
    index.files.map((f) => f.path),
    ["beta-docs/index.html", "beta-docs/a/index.html"],
  );
});

test("parsePublishIndex refuses an unsafe path without echoing it raw", () => {
  const hostile = "beta-docs/v2.38/\n::error title=pwned::injected\n::stop-commands::x/index.html";
  assert.throws(
    () => parsePublishIndex(indexOf("beta-docs/index.html", hostile)),
    (error) => {
      assert.match(error.message, /entry 1 has an unsafe path/);
      assert.doesNotMatch(error.message, WORKFLOW_COMMAND_OR_LINE_BREAK);
      return true;
    },
  );
  for (const text of hostileTexts) {
    assert.throws(
      () => parsePublishIndex(indexOf(text)),
      (error) => !WORKFLOW_COMMAND_OR_LINE_BREAK.test(error.message),
      JSON.stringify(text),
    );
  }
});

test("parsePublishIndex refuses a bad hash, a wrong shape, and invalid JSON without quoting the text", () => {
  assert.throws(
    () =>
      parsePublishIndex(
        JSON.stringify({ version: 1, files: [{ path: "a.html", sha256: "z\n::error::x" }] }),
      ),
    (error) => /entry 0 has no valid sha256/.test(error.message) && !/::error/.test(error.message),
  );
  assert.throws(() => parsePublishIndex(JSON.stringify({ version: 2, files: [] })), /unrecognised/);
  assert.throws(() => parsePublishIndex(JSON.stringify({ version: 1, files: {} })), /unrecognised/);
  assert.throws(() => parsePublishIndex(JSON.stringify({ version: 1, files: [null] })), /entry 0/);
  assert.throws(
    () => parsePublishIndex('{"files": "\n::error::injected'),
    (error) => /not valid JSON/.test(error.message) && !/::error/.test(error.message),
  );
});

test("readPublishIndex reads and validates a file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "docs-index-"));
  try {
    await writeFile(join(dir, "_publish.json"), indexOf("beta-docs/index.html"));
    assert.equal((await readPublishIndex(join(dir, "_publish.json"))).files.length, 1);
    await writeFile(join(dir, "bad.json"), indexOf("a\nb"));
    await assert.rejects(() => readPublishIndex(join(dir, "bad.json")), /unsafe path/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
