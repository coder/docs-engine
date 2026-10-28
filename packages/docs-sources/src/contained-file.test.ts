import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readContainedFile } from "./contained-file.js";

async function checkout() {
  const root = await mkdtemp(path.join(tmpdir(), "contained-file-"));
  await mkdir(path.join(root, "coderd", "apidoc"), { recursive: true });
  return root;
}

test("reads a regular file inside the checkout", async () => {
  const root = await checkout();
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), "{}");
  assert.equal(await readContainedFile(root, "coderd/apidoc/swagger.json"), "{}");
});

test("a missing file is undefined", async () => {
  const root = await checkout();
  assert.equal(await readContainedFile(root, "coderd/apidoc/swagger.json"), undefined);
});

test("rejects a symlinked file without reading the target", async () => {
  const root = await checkout();
  const outside = await mkdtemp(path.join(tmpdir(), "contained-file-secret-"));
  await writeFile(path.join(outside, "secret"), "top secret");
  await symlink(path.join(outside, "secret"), path.join(root, "coderd", "apidoc", "swagger.json"));
  await assert.rejects(readContainedFile(root, "coderd/apidoc/swagger.json"), (error: Error) => {
    assert.match(error.message, /symbolic link/);
    assert.doesNotMatch(error.message, /top secret/);
    return true;
  });
});

test("rejects a symlinked directory on the way", async () => {
  const root = await checkout();
  const outside = await mkdtemp(path.join(tmpdir(), "contained-file-dir-"));
  await writeFile(path.join(outside, "swagger.json"), "{}");
  await symlink(outside, path.join(root, "coderd", "linked"));
  await assert.rejects(readContainedFile(root, "coderd/linked/swagger.json"), /symbolic link/);
});

test("rejects an oversized file and a path that climbs out", async () => {
  const root = await checkout();
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), "x".repeat(20));
  await assert.rejects(readContainedFile(root, "coderd/apidoc/swagger.json", 10), /per-file limit/);
  await assert.rejects(readContainedFile(root, "../etc/passwd"), /inside the checkout/);
});
