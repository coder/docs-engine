import assert from "node:assert/strict";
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
    "",
    `beta-docs/${"a".repeat(1100)}`,
    undefined,
    42,
  ]) {
    assert.equal(isSafeArtifactPath(key), false, JSON.stringify(key));
  }
});

test("describeForLog never lets artifact text start a line or carry a control character", () => {
  const hostile = "x\n::add-mask::secret\r\n::stop-commands::t\u001b[31m";
  const printed = describeForLog(hostile);
  assert.doesNotMatch(printed, /[\r\n]/);
  assert.equal(printed.startsWith("::"), false);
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
      assert.doesNotMatch(error.message, /[\r\n]/);
      assert.doesNotMatch(error.message, /^::/m);
      return true;
    },
  );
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
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "docs-index-"));
  await writeFile(join(dir, "_publish.json"), indexOf("beta-docs/index.html"));
  assert.equal((await readPublishIndex(join(dir, "_publish.json"))).files.length, 1);
  await writeFile(join(dir, "bad.json"), indexOf("a\nb"));
  await assert.rejects(() => readPublishIndex(join(dir, "bad.json")), /unsafe path/);
});
