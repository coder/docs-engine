import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { swaggerFromClone, swaggerFromTree } from "./swagger.js";

async function checkout() {
  const root = await mkdtemp(path.join(tmpdir(), "openapi-source-"));
  await mkdir(path.join(root, "docs"));
  await mkdir(path.join(root, "coderd", "apidoc"), { recursive: true });
  return root;
}

test("reads the Swagger document beside the docs tree", async () => {
  const root = await checkout();
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), '{"swagger":"2.0"}');
  assert.deepEqual(await swaggerFromTree(path.join(root, "docs")), { swagger: "2.0" });
});

test("a symlinked swagger.json is rejected and its target never surfaces", async () => {
  const root = await checkout();
  const outside = await mkdtemp(path.join(tmpdir(), "openapi-source-secret-"));
  await writeFile(path.join(outside, "secret.json"), '{"secret":"do-not-leak"}');
  await symlink(
    path.join(outside, "secret.json"),
    path.join(root, "coderd", "apidoc", "swagger.json"),
  );
  await assert.rejects(swaggerFromTree(path.join(root, "docs")), (error: Error) => {
    assert.match(error.message, /symbolic link/);
    assert.doesNotMatch(error.message, /do-not-leak/);
    return true;
  });
});

test("invalid JSON is reported without the file's content", async () => {
  const root = await checkout();
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), "not json do-not-leak");
  await assert.rejects(swaggerFromTree(path.join(root, "docs")), (error: Error) => {
    assert.match(error.message, /is not valid JSON/);
    assert.doesNotMatch(error.message, /do-not-leak/);
    return true;
  });
});

async function clone() {
  const root = await checkout();
  await writeFile(path.join(root, "docs", "index.md"), "# Docs\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "docs only");
  git("tag", "v0");
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), '{"swagger":"2.0"}');
  git("add", "-A");
  git("commit", "-q", "-m", "swagger");
  git("tag", "v1");
  return root;
}

test("reads the Swagger document at a ref of a clone, and nothing at a ref without one", async () => {
  const root = await clone();
  assert.deepEqual(await swaggerFromClone(root, "main"), { swagger: "2.0" });
  assert.deepEqual(await swaggerFromClone(root, "v1"), { swagger: "2.0" });
  assert.equal(await swaggerFromClone(root, "v0"), undefined);
});

test("a ref the clone doesn't have fails rather than reading as no Swagger document", async () => {
  const root = await clone();
  await assert.rejects(swaggerFromClone(root, "no-such-ref"), /no-such-ref/);
});

test("a broken clone fails rather than reading as no Swagger document", async () => {
  const notAClone = await mkdtemp(path.join(tmpdir(), "openapi-source-"));
  await assert.rejects(swaggerFromClone(notAClone, "main"));
});

test("a ref that starts with a dash is never read as a git option", async () => {
  const root = await clone();
  const out = path.join(await mkdtemp(path.join(tmpdir(), "openapi-source-")), "written");
  await assert.rejects(swaggerFromClone(root, `--output=${out}`));
  await assert.rejects(stat(out), { code: "ENOENT" });
});
