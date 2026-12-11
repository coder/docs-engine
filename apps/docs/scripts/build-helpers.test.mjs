import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { RESERVED_ROUTES } from "@coder/docs-build";
import {
  clearNextDir,
  countPages,
  dirSize,
  holdPaths,
  nestExportedPages,
  nestedPageMoves,
  nestedPagePath,
  nextBuildEnv,
  pathsToHold,
  restorePaths,
  unionInto,
} from "./build-helpers.mjs";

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

// A pass must see only its own version's content, and never the shared
// public/ (next build copies public/ into out/; the stitch copies it once
// instead).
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
  assert.equal(
    await readFile(path.join(dir, "content/release/2.36/index.md"), "utf8"),
    "nested id",
  );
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
  assert.equal(
    await readFile(path.join(dir, "other/main/index.md"), "utf8"),
    "something else called main",
  );
});

test("holdPaths rejects a non-ENOENT stat failure instead of silently skipping it", async () => {
  await write("dir/blocker", "a regular file, not a directory");
  await assert.rejects(
    holdPaths(path.join(dir, "hold"), [path.join(dir, "dir", "blocker", "child")]),
    { code: "ENOTDIR" },
  );
});

test("unionInto overlays sources in order so the last one wins a path collision", async () => {
  await write("stage/2.36/v2.36/admin/index.html", "v2.36 admin");
  await write("stage/2.36/404.html", "404 from 2.36");
  await write("stage/2.37/index.html", "root from latest");
  await write("stage/2.37/404.html", "404 from latest");
  const out = path.join(dir, "out");

  await unionInto(out, [path.join(dir, "stage", "2.36"), path.join(dir, "stage", "2.37")]);

  assert.equal(await readFile(path.join(out, "v2.36/admin/index.html"), "utf8"), "v2.36 admin");
  assert.equal(await readFile(path.join(out, "index.html"), "utf8"), "root from latest");
  assert.equal(await readFile(path.join(out, "404.html"), "utf8"), "404 from latest");
});

test("unionInto refuses a missing source instead of silently skipping a version", async () => {
  await assert.rejects(unionInto(path.join(dir, "out"), [path.join(dir, "stage", "absent")]), {
    code: "ENOENT",
  });
});

// Each pass emits its own hashed _next/ chunks, so a same-named chunk from a
// later stage must be byte-identical to the one already unioned in, or a
// page could load another pass's code.
test("unionInto accepts a _next/ chunk that collides with identical bytes", async () => {
  await write("stage/a/_next/static/chunks/x.js", "same bytes");
  await write("stage/b/_next/static/chunks/x.js", "same bytes");
  const out = path.join(dir, "out");

  await unionInto(out, [path.join(dir, "stage", "a"), path.join(dir, "stage", "b")]);

  assert.equal(await readFile(path.join(out, "_next/static/chunks/x.js"), "utf8"), "same bytes");
});

test("unionInto rejects a _next/ chunk that collides with different bytes", async () => {
  await write("stage/a/_next/static/chunks/x.js", "from stage a");
  await write("stage/b/_next/static/chunks/x.js", "from stage b");

  await assert.rejects(
    unionInto(path.join(dir, "out"), [path.join(dir, "stage", "a"), path.join(dir, "stage", "b")]),
    /chunk collision with different content: .*_next.*x\.js/,
  );
});

test("unionInto still last-wins a non-_next/ path that differs across stages", async () => {
  await write("stage/a/404.html", "404 from a");
  await write("stage/b/404.html", "404 from b");
  const out = path.join(dir, "out");

  await unionInto(out, [path.join(dir, "stage", "a"), path.join(dir, "stage", "b")]);

  assert.equal(await readFile(path.join(out, "404.html"), "utf8"), "404 from b");
});

// countPages backs the per-pass page assertion against the slug manifest.
test("nestExportedPages publishes a no-slash export in the index.html layout the router reads", async () => {
  // The files a `trailingSlash: false` pass writes, from a real fixture export.
  for (const rel of [
    "index.html",
    "index.txt",
    "404.html",
    "_not-found.html",
    "_not-found.txt",
    "admin.html",
    "admin.txt",
    "admin/__next._tree.txt",
    "admin/users.html",
    "admin/users.txt",
    "v0.1.html",
    "v0.1.txt",
    "v0.1/admin.html",
    "@v0.1.2.html",
    "@v0.1.2.txt",
    "llms.txt",
    "sitemap.xml",
  ]) {
    await write(rel, rel);
  }
  assert.equal(await nestExportedPages(dir), 8);
  for (const [rel, from] of [
    ["index.html", "index.html"],
    ["index.txt", "index.txt"],
    ["404.html", "404.html"],
    ["_not-found/index.html", "_not-found.html"],
    ["_not-found.txt", "_not-found.txt"],
    ["admin/index.html", "admin.html"],
    ["admin.txt", "admin.txt"],
    ["admin/users/index.html", "admin/users.html"],
    ["admin/users.txt", "admin/users.txt"],
    ["v0.1/index.html", "v0.1.html"],
    ["v0.1/index.txt", "v0.1.txt"],
    ["v0.1/admin/index.html", "v0.1/admin.html"],
    ["@v0.1.2/index.html", "@v0.1.2.html"],
    ["@v0.1.2/index.txt", "@v0.1.2.txt"],
    ["llms.txt", "llms.txt"],
  ]) {
    assert.equal(await readFile(path.join(dir, rel), "utf8"), from, rel);
  }
  for (const rel of ["admin.html", "v0.1.html", "v0.1.txt", "_not-found.html"]) {
    assert.equal(await exists(rel), false, rel);
  }
  assert.equal(await countPages(dir, ["v0.1"]), 2);
});

test("nestedPagePath nests a non-page .html file too, so a static HTML asset moves to <name>/index.html", () => {
  assert.equal(nestedPagePath("google1234abcd.html"), "google1234abcd/index.html");
  assert.equal(nestedPagePath("brand/press.html"), "brand/press/index.html");
});

test("nestedPageMoves refuses a page whose nested path the export already holds", () => {
  assert.throws(
    () => nestedPageMoves(["admin.html", "admin/index.html"]),
    /admin\.html collides with admin\/index\.html/,
  );
  assert.deepEqual(nestedPageMoves(["admin/index.html", "index.html"]), []);
});

test("countPages counts index.html under the root prefix, excluding 404/_not-found/other versions", async () => {
  await write("stage/index.html", "root");
  await write("stage/admin/index.html", "admin");
  await write("stage/404/index.html", "404 page");
  await write("stage/_not-found/index.html", "not found");
  await write("stage/v0.1/index.html", "other version root");
  await write("stage/@v0.1.3/index.html", "a tag's root");
  await write("stage/@main/index.html", "main's root");

  assert.equal(await countPages(path.join(dir, "stage"), []), 2);
});

test("countPages leaves out pages under a route the app owns", async () => {
  await write("stage/index.html", "root");
  for (const route of RESERVED_ROUTES) await write(`stage/${route}/index.html`, "app page");

  assert.equal(await countPages(path.join(dir, "stage"), []), 1);
});

test("countPages counts index.html under a version prefix, including its own root", async () => {
  await write("stage/v0.1/index.html", "v0.1 root");
  await write("stage/v0.1/admin/users/index.html", "v0.1 admin users");

  assert.equal(await countPages(path.join(dir, "stage"), ["v0.1"]), 2);
});

test("countPages works with a nested (slashed) version prefix", async () => {
  await write("stage/@release/2.36/index.html", "release root");
  await write("stage/@release/2.36/admin/index.html", "release admin");

  assert.equal(await countPages(path.join(dir, "stage"), ["@release", "2.36"]), 2);
});

test("countPages returns 0 for a missing prefix directory instead of throwing", async () => {
  await write("stage/index.html", "root");
  assert.equal(await countPages(path.join(dir, "stage"), ["@absent"]), 0);
});

// dirSize backs the `[build] stitching N stages (X MB)` log line.
test("dirSize sums the bytes of every file under dir, recursively", async () => {
  await write("stage/a.txt", "12345");
  await write("stage/nested/b.txt", "1234567890");

  assert.equal(await dirSize(path.join(dir, "stage")), 5 + 10);
});

test("dirSize returns 0 for an empty directory", async () => {
  await mkdir(path.join(dir, "empty"), { recursive: true });
  assert.equal(await dirSize(path.join(dir, "empty")), 0);
});

// The publisher restores one Turbopack cache per version into .next/cache
// before a single-version build; a multi-version build must still start every
// pass cold, because a cache from a different graph costs more than it saves.
test("clearNextDir keeps .next/cache and removes everything else when asked", async () => {
  await write(".next/cache/turbopack/db", "warm");
  await write(".next/server/app/index.html", "stale");
  await write(".next/BUILD_ID", "stale");

  await clearNextDir(path.join(dir, ".next"), { keepCache: true });

  assert.equal(await exists(".next/cache/turbopack/db"), true);
  assert.equal(await exists(".next/server"), false);
  assert.equal(await exists(".next/BUILD_ID"), false);
});

test("clearNextDir removes the whole directory, cache included, when not asked to keep it", async () => {
  await write(".next/cache/turbopack/db", "warm");
  await write(".next/BUILD_ID", "stale");

  await clearNextDir(path.join(dir, ".next"), { keepCache: false });

  assert.equal(await exists(".next"), false);
});

test("clearNextDir tolerates a missing .next either way", async () => {
  await clearNextDir(path.join(dir, ".next"), { keepCache: true });
  await clearNextDir(path.join(dir, ".next"), { keepCache: false });
  assert.equal(await exists(".next"), false);
});

test("nextBuildEnv caps Turbopack's loader pools at one worker unless the caller set a value", () => {
  assert.equal(nextBuildEnv({ PATH: "/bin" }).TURBO_TASKS_AVAILABLE_PARALLELISM, "1");
  assert.equal(nextBuildEnv({ PATH: "/bin" }).PATH, "/bin");
  assert.equal(
    nextBuildEnv({ TURBO_TASKS_AVAILABLE_PARALLELISM: "4" }).TURBO_TASKS_AVAILABLE_PARALLELISM,
    "4",
  );
});
