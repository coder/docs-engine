import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { createLocalTreeProvider } from "./local-tree.js";

const version: DocVersion = { id: "main", label: "Main", ref: "main", latest: true };
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "docs-sources-local-"));
  await writeFile(
    path.join(root, "manifest.json"),
    JSON.stringify({ versions: ["main"], routes: [{ title: "Home", path: "./index.md" }] }),
  );
  await writeFile(path.join(root, "index.md"), "# Home\n");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("createLocalTreeProvider lists the single bundled version", async () => {
  const provider = createLocalTreeProvider({ docsRoot: root, version });
  assert.deepEqual(await provider.listVersions(), [version]);
});

test("createLocalTreeProvider loads the local tree as a DocSource", async () => {
  const provider = createLocalTreeProvider({ docsRoot: root, version });
  const source = await provider.loadVersion(version);
  assert.equal(source.files[0]?.path, "index.md");
  assert.equal(source.files[0]?.content, "# Home\n");
  assert.equal(source.manifest.routes[0]?.title, "Home");
});

test("createLocalTreeProvider applies the version's default manifest policy", async () => {
  await writeFile(
    path.join(root, "manifest.json"),
    JSON.stringify({
      versions: ["main"],
      routes: [{ title: "Home", path: "./index.md" }, { path: "./untitled.md" }],
    }),
  );
  const historical: DocVersion = { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" };
  const lenient = await createLocalTreeProvider({
    docsRoot: root,
    version: historical,
  }).loadVersion(historical);
  assert.deepEqual(
    lenient.manifestIssues?.map((issue) => issue.path),
    ["routes[1].title"],
  );
  await assert.rejects(
    () => createLocalTreeProvider({ docsRoot: root, version }).loadVersion(version),
    /invalid manifest\.json/,
  );
});

test("createLocalTreeProvider honours a per-version manifest override", async () => {
  await writeFile(
    path.join(root, "manifest.json"),
    JSON.stringify({
      versions: ["main"],
      routes: [{ title: "Home", path: "./index.md" }, { path: "./untitled.md" }],
    }),
  );
  const pinned: DocVersion = {
    id: "2.36",
    label: "v2.36",
    ref: "v2.36.4",
    pipeline: { manifest: "strict" },
  };
  await assert.rejects(
    () => createLocalTreeProvider({ docsRoot: root, version: pinned }).loadVersion(pinned),
    /invalid manifest\.json/,
  );
  const relaxed: DocVersion = { ...version, pipeline: { manifest: "lenient" } };
  const source = await createLocalTreeProvider({ docsRoot: root, version: relaxed }).loadVersion(
    relaxed,
  );
  assert.equal(source.manifestIssues?.length, 1);
});
