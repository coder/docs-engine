import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { holdPaths, pathsToHold, restorePaths, unionInto } from "./build-helpers.mjs";

let dir;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "docs-build-helpers-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function write(rel, content) {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

const exists = (rel) =>
  stat(path.join(dir, rel)).then(
    () => true,
    () => false,
  );

// DOCS-845: a pass must see only its own version's content, and never the
// shared public/ (next build copies public/ into out/; the stitch copies it
// once instead).
test("pathsToHold names every other version's content dir plus public/", () => {
  const versions = [{ id: "2.37", latest: true }, { id: "2.36" }, { id: "main" }];
  assert.deepEqual(pathsToHold(dir, versions, "2.36"), [
    path.join(dir, "content", "2.37"),
    path.join(dir, "content", "main"),
    path.join(dir, "public"),
  ]);
});

test("holdPaths moves existing paths aside and restorePaths brings them back intact", async () => {
  await write("content/2.37/index.md", "latest");
  await write("content/release/2.36/index.md", "nested id");
  await write("public/images/logo.svg", "<svg/>");
  const hold = path.join(dir, ".stage", "hold");

  const moves = await holdPaths(hold, [
    path.join(dir, "content", "2.37"),
    path.join(dir, "content", "release", "2.36"),
    path.join(dir, "content", "missing"),
    path.join(dir, "public"),
  ]);

  assert.equal(moves.length, 3, "a missing path is skipped, not an error");
  assert.equal(await exists("content/2.37"), false);
  assert.equal(await exists("content/release/2.36"), false);
  assert.equal(await exists("public"), false);

  await restorePaths(moves);
  assert.equal(await readFile(path.join(dir, "content/2.37/index.md"), "utf8"), "latest");
  assert.equal(await readFile(path.join(dir, "content/release/2.36/index.md"), "utf8"), "nested id");
  assert.equal(await readFile(path.join(dir, "public/images/logo.svg"), "utf8"), "<svg/>");
});

test("holdPaths keeps two paths with the same basename apart", async () => {
  await write("content/main/index.md", "a version called main");
  await write("other/main/index.md", "something else called main");
  const moves = await holdPaths(path.join(dir, "hold"), [
    path.join(dir, "content", "main"),
    path.join(dir, "other", "main"),
  ]);
  assert.equal(moves.length, 2);
  assert.notEqual(moves[0].to, moves[1].to);
  await restorePaths(moves);
  assert.equal(await readFile(path.join(dir, "other/main/index.md"), "utf8"), "something else called main");
});

test("unionInto overlays sources in order so the last one wins a path collision", async () => {
  await write("stage/2.36/@2.36/admin/index.html", "v2.36 admin");
  await write("stage/2.36/404.html", "404 from 2.36");
  await write("stage/2.37/index.html", "root from latest");
  await write("stage/2.37/404.html", "404 from latest");
  const out = path.join(dir, "out");

  await unionInto(out, [path.join(dir, "stage", "2.36"), path.join(dir, "stage", "2.37")]);

  assert.equal(await readFile(path.join(out, "@2.36/admin/index.html"), "utf8"), "v2.36 admin");
  assert.equal(await readFile(path.join(out, "index.html"), "utf8"), "root from latest");
  assert.equal(await readFile(path.join(out, "404.html"), "utf8"), "404 from latest");
});

test("unionInto refuses a missing source instead of silently skipping a version", async () => {
  await assert.rejects(unionInto(path.join(dir, "out"), [path.join(dir, "stage", "absent")]));
});
