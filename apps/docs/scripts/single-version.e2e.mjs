import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// The publisher workflow builds through `pnpm turbo run build
// --filter=@coder/docs-site`, not a plain `pnpm run build` inside apps/docs:
// Turborepo only passes through the environment variables a task declares
// (turbo.json), so this must go through turbo too, from the repo root, or a
// regression there (task 7 review C1) would build and pass with the
// fixture corpus while the actual publisher silently ships it as a real
// version.
const repoRoot = path.dirname(path.dirname(appDir));
const run = (args, env, cwd = appDir) => {
  const result = spawnSync("pnpm", args, { cwd, env: { ...process.env, ...env }, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${args.join(" ")} failed`);
};
const listFiles = async (dir) =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));

async function buildSingle(env) {
  const published = { ...env, DOCS_PUBLISH: "1" };
  run(["turbo", "run", "build", "--filter=@coder/docs-site"], published, repoRoot);
  run(["--filter", "@coder/docs-site", "archive:layout"], published, repoRoot);
  return path.join(appDir, ".archive");
}

const fixture = {
  DOCS_ROOT: path.join(appDir, "fixtures", "docs"),
  DOCS_SOURCE_REPO: "https://github.com/coder/coder",
  DOCS_ENGINE_SHA: "0123456789abcdef0123456789abcdef01234567",
};

// Non-root line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.1", DOCS_VERSION_REF: "release/0.1", DOCS_VERSION_CHANNEL: "stable", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/@0.1/admin/index.html"), "page under base path and version prefix");
  assert.ok(files.some((f) => f.startsWith("beta-docs/@0.1/_next/static/")), "_next under the version prefix");
  assert.ok(files.includes("beta-docs/@0.1/api/search"), "search index under the version prefix");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/_next/")), "no unprefixed _next");
  const html = await readFile(path.join(out, "beta-docs", "@0.1", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/@0\.1\/_next\/static\//, "asset URLs carry the asset prefix");
  assert.doesNotMatch(html, /"\/_next\/static\//, "no root-relative asset URLs");
  assert.match(html, /\/beta-docs\/@0\.1\/api\/search/, "search client fetches the versioned index");
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  assert.equal(index.version, 1);
  assert.equal(index.files.length, files.length - 1, "index lists every file but itself");
  assert.equal(index.files.find((f) => f.path === "beta-docs/@0.1/api/search")?.contentType, "application/json; charset=utf-8");
}

// Root (mainline) line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.2", DOCS_VERSION_REF: "release/0.2", DOCS_VERSION_CHANNEL: "mainline", DOCS_VERSION_ROOT: "1", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/admin/index.html"), "root pages under the base path only");
  assert.ok(files.some((f) => f.startsWith("beta-docs/_next/static/")), "_next under the base path");
  assert.ok(files.includes("beta-docs/api/search"), "search index at the base path");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/@0.2/")), "no version prefix for the root version");
  const html = await readFile(path.join(out, "beta-docs", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/_next\/static\//);
}

console.log("single-version e2e: ok");
