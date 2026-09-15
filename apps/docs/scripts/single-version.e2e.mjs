import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseManifestItems, resolveRoute } from "@coder/docs-manifest";
// The router's own mapping, imported from the router rather than reimplemented
// here: the whole point of the round-trip below is that the two halves of the
// path contract are the same code, not two hand-written literal sets that can
// drift apart while both suites stay green.
import { archiveKey } from "../../router/lib/archive.ts";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// The publisher workflow builds through `pnpm turbo run build
// --filter=@coder/docs-site`, not a plain `pnpm run build` inside apps/docs:
// Turborepo only passes through the environment variables a task declares
// (turbo.json), so this must go through turbo too, from the repo root, or a
// regression there would build and pass with the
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

const BASE_PATH = "/beta-docs";
const store = "https://abc123.private.blob.vercel-storage.com";
const shaFor = { "0.1": "a".repeat(40), "0.2": "b".repeat(40) };
const prefixFor = (id) => `versions/${id}/${shaFor[id]}`;
const item = (id) => ({
  id,
  label: `v${id}`,
  ref: `release/${id}`,
  sha: shaFor[id],
  deployment: `${store}/${prefixFor(id)}`,
  publishedAt: "2026-09-05T00:00:00Z",
});
// 0.2 is the mainline (the root version), 0.1 an ordinary line: exactly the
// two fixtures built below.
const manifest = parseManifestItems({ "line_0-1": item("0.1"), "line_0-2": item("0.2"), mainline: "0.2" });

/**
 * The one seam a 404 in production hides behind: the layout writes keys, the
 * router computes keys, and nothing else compares them. Take request paths of
 * the shapes a reader actually sends, put them through the router's own
 * `resolveRoute` and `archiveKey`, and require every resulting key to name a
 * file the layout just wrote into `_publish.json`.
 *
 * @param {string} out - the .archive directory the layout just produced
 * @param {{ id: string; root: boolean }} version
 */
async function assertRoundTrip(out, { id, root }) {
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  const written = new Set(index.files.map((file) => file.path));
  const prefix = prefixFor(id);
  const base = root ? BASE_PATH : `${BASE_PATH}/@${id}`;
  const asset = [...written].find((file) => file.startsWith(`${base.slice(1)}/_next/static/`));
  assert.ok(asset, `${id}: the layout wrote fingerprinted assets under ${base.slice(1)}/_next/static/`);
  const requestPaths = [
    `${base}/`,
    `${base}/admin/`,
    `/${asset}`,
    `${base}/api/search`,
    // The mainline is addressable by id as well as at the base path, and both
    // forms must land on the same (root-laid-out) keys.
    ...(root ? [`${BASE_PATH}/@${id}/`, `${BASE_PATH}/@${id}/admin/`] : []),
  ];
  for (const requestPath of requestPaths) {
    const target = resolveRoute(requestPath, manifest, { basePath: BASE_PATH });
    assert.ok(target, `${requestPath} resolves to a version`);
    assert.equal(target.versionId, id, `${requestPath} resolves to ${id}`);
    const mapped = archiveKey(target);
    assert.equal(mapped.kind, "object", `${requestPath} maps to an object, not a redirect`);
    assert.ok(mapped.key.startsWith(`${prefix}/`), `${requestPath} stays inside ${prefix}`);
    const key = mapped.key.slice(prefix.length + 1);
    assert.ok(written.has(key), `${requestPath} -> ${key} is not in _publish.json`);
  }
  // A page path without its trailing slash is a redirect, never a miss: the
  // export is built with trailingSlash: true and has no object at that key.
  assert.deepEqual(archiveKey(resolveRoute(`${base}/admin`, manifest, { basePath: BASE_PATH })), {
    kind: "redirect",
    location: `${base}/admin/`,
  });
}

// Non-root line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.1", DOCS_VERSION_REF: "release/0.1", DOCS_VERSION_CHANNEL: "stable", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/@0.1/admin/index.html"), "page under base path and version prefix");
  assert.ok(files.some((f) => f.startsWith("beta-docs/@0.1/_next/static/")), "_next under the version prefix");
  assert.ok(files.includes("beta-docs/@0.1/api/search"), "search index under the version prefix");
  // Root-relative image and favicon URLs must carry the base path, or the host
  // (coder.com) would be asked for /images/... and /favicon-*.svg at its root.
  const nonRootHtml = await readFile(path.join(out, "beta-docs/@0.1/index.html"), "utf8");
  assert.match(nonRootHtml, /src="\/beta-docs\/images\/logo\.svg"/, "image src carries the base path");
  assert.match(nonRootHtml, /href="\/beta-docs\/favicon-light\.svg"/, "favicon href carries the base path");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/_next/")), "no unprefixed _next");
  const html = await readFile(path.join(out, "beta-docs", "@0.1", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/@0\.1\/_next\/static\//, "asset URLs carry the asset prefix");
  assert.doesNotMatch(html, /"\/_next\/static\//, "no root-relative asset URLs");
  assert.match(html, /\/beta-docs\/@0\.1\/api\/search/, "search client fetches the versioned index");
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  assert.equal(index.version, 1);
  assert.equal(index.files.length, files.length - 1, "index lists every file but itself");
  assert.equal(index.files.find((f) => f.path === "beta-docs/@0.1/api/search")?.contentType, "application/json; charset=utf-8");
  await assertRoundTrip(out, { id: "0.1", root: false });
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
  await assertRoundTrip(out, { id: "0.2", root: true });
}

console.log("single-version e2e: ok");
