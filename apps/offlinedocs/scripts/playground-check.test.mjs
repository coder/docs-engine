import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { OPENAPI_PLAYGROUND_MARKERS } from "@coder/docs-next/next-config";
import { findPlaygroundCode } from "./playground-check-helpers.mjs";

async function exportWith(files) {
  const dir = await mkdtemp(path.join(tmpdir(), "playground-check-"));
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}

test("finds each marker in the export's JavaScript", async (t) => {
  for (const marker of OPENAPI_PLAYGROUND_MARKERS) {
    const dir = await exportWith({
      "_next/static/chunks/a.js": "console.log(1)",
      "_next/static/chunks/b.js": `sessionStorage.getItem(${JSON.stringify(marker)})`,
    });
    t.after(() => rm(dir, { recursive: true, force: true }));
    assert.deepEqual(await findPlaygroundCode(dir), [
      { file: path.join("_next", "static", "chunks", "b.js"), markers: [marker] },
    ]);
  }
});

test("passes an export without playground code, and ignores page data", async (t) => {
  const dir = await exportWith({
    "_next/static/chunks/a.js": "console.log(1)",
    "reference/api/index.html": "<p>grant_type</p>",
    "reference/api/index.txt": "device_code",
  });
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.deepEqual(await findPlaygroundCode(dir), []);
});

test("fails closed on a missing export or one with no JavaScript", async (t) => {
  const dir = await exportWith({ "index.html": "<p></p>" });
  t.after(() => rm(dir, { recursive: true, force: true }));
  await assert.rejects(findPlaygroundCode(dir), /no JavaScript/);
  await assert.rejects(findPlaygroundCode(path.join(dir, "missing")), /is missing/);
});
