import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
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
  await write("images/demo.mp4", "not really a video");

  const source = await readDocTree(root);

  // manifest.json is not a doc file; files are raw and sorted by path.
  assert.deepEqual(
    source.files.map((file) => file.path),
    ["README.md", "about/screenshots.md"],
  );
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# Home\n");
  assert.equal(source.manifest.routes[0]?.title, "Home");
  // Videos are collected beside images: the shared extension list covers both.
  assert.deepEqual(
    source.images.map((image) => image.path),
    ["/images/demo.mp4", "/images/icons/home.svg"],
  );
  assert.equal(
    source.images.find((image) => image.path === "/images/icons/home.svg")?.sourcePath,
    path.join(root, "images/icons/home.svg"),
  );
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

// Creating a symlink needs a privilege a Windows runner may not hold.
test(
  "readDocTree refuses a docs root that is a symbolic link",
  { skip: process.platform === "win32" },
  async () => {
    await write("real/index.md", "# Index\n");
    await write("real/manifest.json", JSON.stringify({ versions: ["main"], routes: [] }));
    const link = path.join(root, "link");
    await symlink(path.join(root, "real"), link, "dir");
    await assert.rejects(() => readDocTree(link), /is a symbolic link/);
    assert.deepEqual((await readDocTree(path.join(root, "real"))).files.length, 1);
  },
);

test("readDocTree refuses a docs root that is a file", async () => {
  await write("file.md", "# Index\n");
  await assert.rejects(() => readDocTree(path.join(root, "file.md")), /not a directory/);
});

test("readDocTree rejects a file over the per-file size cap, naming it", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("big.md", "x".repeat(64));
  await assert.rejects(() => readDocTree(root, { maxFileBytes: 16 }), /big\.md.*per-file limit/);
});

test("readDocTree rejects a tree over the aggregate size cap", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("a.md", "x".repeat(40));
  await write("images/b.png", "x".repeat(40));
  await assert.rejects(
    () => readDocTree(root, { maxFileBytes: 64, maxTotalBytes: 64 }),
    /aggregate size limit/,
  );
});

test("a video gets the media cap, not the image cap, and is named when it exceeds it", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("images/clip.mp4", "v".repeat(40));
  await write("images/still.png", "p".repeat(10));
  // 40 bytes is over the 32-byte file cap but under the 64-byte media cap
  // (the 27-byte manifest and the 10-byte image stay under the file cap).
  const source = await readDocTree(root, { maxFileBytes: 32, maxMediaFileBytes: 64 });
  assert.deepEqual(
    source.images.map((image) => image.path),
    ["/images/clip.mp4", "/images/still.png"],
  );
  await assert.rejects(
    () => readDocTree(root, { maxFileBytes: 32, maxMediaFileBytes: 36 }),
    /clip\.mp4 is 40 bytes, over the 36-byte per-file limit for videos/,
  );
});

test("readDocTree rejects a manifest over the per-file size cap, naming it", async () => {
  // The manifest is neither a doc nor an image extension, so the capped loop
  // skips it — yet it is read on every load. It must be capped like the rest.
  await write("index.md", "# ok\n");
  await write("manifest.json", JSON.stringify({ versions: [], routes: [], pad: "x".repeat(64) }));
  await assert.rejects(
    () => readDocTree(root, { maxFileBytes: 32 }),
    /manifest\.json.*per-file limit/,
  );
});

test("readDocTree counts the manifest toward the aggregate size cap", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("a.md", "x".repeat(48));
  await assert.rejects(
    () => readDocTree(root, { maxTotalBytes: 64 }),
    /aggregate size limit at manifest\.json/,
  );
});

test("readDocTree rejects a tree over the file-count cap, naming the file that crossed it", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("a.md", "# a\n");
  await write("b.md", "# b\n");
  await write("images/c.png", "png");
  await assert.rejects(
    () => readDocTree(root, { maxFiles: 2 }),
    /2-file count limit at images\/c\.png/,
  );
  const source = await readDocTree(root, { maxFiles: 3 });
  assert.equal(source.files.length + source.images.length, 3);
});

test("readDocTree leaves ordinary trees under the default caps alone", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("index.md", "# Index\n");
  const source = await readDocTree(root);
  assert.deepEqual(
    source.files.map((file) => file.path),
    ["index.md"],
  );
});

test("readDocTree loads experiments.json beside the manifest when present", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write(
    "experiments.json",
    JSON.stringify({
      schemaVersion: 1,
      experiments: [{ id: "flag-a", displayName: "Flag A", description: "", safe: true }],
    }),
  );
  const source = await readDocTree(root);
  assert.deepEqual(
    source.experiments?.map((e) => e.id),
    ["flag-a"],
  );
});

test("readDocTree leaves experiments undefined for a tree without the file", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  const source = await readDocTree(root);
  assert.equal(source.experiments, undefined);
});

test("readDocTree rejects a malformed experiments.json, naming the file", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("experiments.json", JSON.stringify({ schemaVersion: 1, experiments: [{ id: 1 }] }));
  await assert.rejects(() => readDocTree(root), /experiments\.json/);
});

test("readDocTree counts experiments.json toward the aggregate size cap", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write(
    "experiments.json",
    JSON.stringify({ schemaVersion: 1, experiments: [], pad: "x".repeat(48) }),
  );
  await assert.rejects(
    () => readDocTree(root, { maxTotalBytes: 64 }),
    /aggregate size limit at experiments\.json/,
  );
});

const badManifest = JSON.stringify({
  versions: ["main"],
  routes: [{ title: "Home", path: "./index.md" }, { path: "./untitled.md" }],
});

test("readDocTree parses the manifest strictly by default", async () => {
  await write("manifest.json", badManifest);
  await write("index.md", "# Home\n");
  await assert.rejects(() => readDocTree(root), /invalid manifest\.json: routes\[1\]\.title/);
});

test("readDocTree in lenient manifest mode skips bad nodes and carries the issues", async () => {
  await write("manifest.json", badManifest);
  await write("index.md", "# Home\n");
  const source = await readDocTree(root, { manifestMode: "lenient" });
  assert.deepEqual(source.manifest.routes, [{ title: "Home", path: "./index.md" }]);
  assert.deepEqual(
    source.manifestIssues?.map((issue) => issue.path),
    ["routes[1].title"],
  );
});

test("readDocTree leaves manifestIssues off a clean manifest in lenient mode", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  const source = await readDocTree(root, { manifestMode: "lenient" });
  assert.equal(Object.hasOwn(source, "manifestIssues"), false);
});
