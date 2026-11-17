import assert from "node:assert/strict";
import { test } from "node:test";
import { parseObjectIndex } from "./object-index.js";

test("parseObjectIndex returns the recorded files of a version 1 index", () => {
  const text = JSON.stringify({
    version: 1,
    files: { "docs/index.html": { sha256: "a", bytes: 1 }, "_redirects.json": { sha256: "b" } },
  });
  assert.deepEqual(Object.keys(parseObjectIndex(text)), ["docs/index.html", "_redirects.json"]);
  assert.deepEqual(parseObjectIndex('{"version":1,"files":{}}'), {});
});

test("parseObjectIndex refuses text that is not a version 1 index", () => {
  assert.throws(() => parseObjectIndex("{"), /not valid JSON/);
  for (const text of [
    "null",
    "[]",
    '{"files":{}}',
    '{"version":2,"files":{}}',
    '{"version":1}',
    '{"version":1,"files":null}',
    '{"version":1,"files":["docs/index.html"]}',
    '{"version":1,"files":"docs/index.html"}',
  ]) {
    assert.throws(() => parseObjectIndex(text), /unrecognised format/, text);
  }
});
