import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { readDocTree } from "./read-tree.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "docs-sources-read-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(rel: string, content: string): Promise<void> {
  const abs = path.join(root, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

test("readDocTree returns raw files, the parsed manifest, and served images", async () => {
  await write(
    "manifest.json",
    JSON.stringify({ versions: ["main"], routes: [{ title: "Home", path: "./README.md" }] }),
  );
  await write("README.md", "# Home\n");
  await write("about/screenshots.md", "# Screenshots\n");
  await write("images/icons/home.svg", "<svg />");

  const source = await readDocTree(root);

  // manifest.json is not a doc file; files are raw and sorted by path.
  assert.deepEqual(
    source.files.map((file) => file.path),
    ["README.md", "about/screenshots.md"],
  );
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# Home\n");
  assert.equal(source.manifest.routes[0]?.title, "Home");
  assert.deepEqual(
    source.images.map((image) => image.path),
    ["/images/icons/home.svg"],
  );
  assert.equal(source.images[0]?.sourcePath, path.join(root, "images/icons/home.svg"));
});

test("readDocTree skips dot-directories by default and can include them", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("index.md", "# Index\n");
  await write(".style/ignored.md", "# Nope\n");

  const skipped = await readDocTree(root);
  assert.deepEqual(
    skipped.files.map((file) => file.path),
    ["index.md"],
  );

  const included = await readDocTree(root, { includeDotfiles: true });
  assert.deepEqual(
    included.files.map((file) => file.path),
    [".style/ignored.md", "index.md"],
  );
});

test("readDocTree throws when the manifest is missing", async () => {
  await write("index.md", "# Index\n");
  await assert.rejects(() => readDocTree(root));
});
