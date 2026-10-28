import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { swaggerFromTree } from "./openapi-source.mjs";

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
  await assert.rejects(swaggerFromTree(path.join(root, "docs")), (error) => {
    assert.match(error.message, /symbolic link/);
    assert.doesNotMatch(error.message, /do-not-leak/);
    return true;
  });
});

test("invalid JSON is reported without the file's content", async () => {
  const root = await checkout();
  await writeFile(path.join(root, "coderd", "apidoc", "swagger.json"), "not json do-not-leak");
  await assert.rejects(swaggerFromTree(path.join(root, "docs")), (error) => {
    assert.match(error.message, /is not valid JSON/);
    assert.doesNotMatch(error.message, /do-not-leak/);
    return true;
  });
});
