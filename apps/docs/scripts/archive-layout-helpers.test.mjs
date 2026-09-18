import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  aliasPlainTextPaths,
  assertSingleVersionSynced,
  buildPublishIndex,
  contentTypeFor,
  layoutPlan,
  markdownTwinRelocations,
  relocateMarkdownTwins,
  relocatedTwinPath,
} from "./archive-layout-helpers.mjs";

const files = [
  "index.html",
  "admin/index.html",
  "admin/index.txt",
  "_next/static/chunks/a.js",
  "api/search",
  "images/logo.svg",
  "404.html",
];

test("root version, no base path: files keep their paths", () => {
  const plan = layoutPlan({ basePath: "", assetPrefix: undefined, files });
  assert.deepEqual(
    plan.moves.map((m) => m.to),
    files,
  );
});

test("root version under a base path: everything moves under it", () => {
  const plan = layoutPlan({ basePath: "/beta-docs", assetPrefix: "/beta-docs", files });
  assert.deepEqual(
    plan.moves.map((m) => m.to),
    files.map((f) => `beta-docs/${f}`),
  );
});

test("a non-root version puts _next and the search index under its own prefix", () => {
  const plan = layoutPlan({
    basePath: "/beta-docs",
    assetPrefix: "/beta-docs/@2.36",
    files: ["@2.36/admin/index.html", "_next/static/chunks/a.js", "api/search", "images/logo.svg"],
  });
  assert.deepEqual(plan.moves, [
    { from: "@2.36/admin/index.html", to: "beta-docs/@2.36/admin/index.html" },
    { from: "_next/static/chunks/a.js", to: "beta-docs/@2.36/_next/static/chunks/a.js" },
    { from: "api/search", to: "beta-docs/@2.36/api/search" },
    { from: "images/logo.svg", to: "beta-docs/images/logo.svg" },
  ]);
});

test("without a base path a non-root version still prefixes its assets", () => {
  const plan = layoutPlan({
    basePath: "",
    assetPrefix: "/@2.36",
    files: ["_next/x.js", "api/search", "@2.36/index.html"],
  });
  assert.deepEqual(
    plan.moves.map((m) => m.to),
    ["@2.36/_next/x.js", "@2.36/api/search", "@2.36/index.html"],
  );
});

test("semantic search assets follow the baseline into each version's asset prefix", () => {
  const assets = [
    "api/search-semantic/manifest.json",
    `api/search-semantic/immutable/${"a".repeat(64)}/chunks.json`,
    `api/search-semantic/immutable/${"a".repeat(64)}/vectors.f32`,
    `api/search-semantic/immutable/${"b".repeat(64)}/worker.js`,
    `api/search-semantic/immutable/${"c".repeat(64)}/wasm/ort-wasm-simd-threaded.wasm`,
    `api/search-semantic/immutable/${"d".repeat(64)}/models/revision/Xenova/model/onnx/model_quantized.onnx`,
  ];
  for (const basePath of ["", "/beta-docs"]) {
    const assetPrefix = `${basePath}/@2.36`;
    const plan = layoutPlan({ basePath, assetPrefix, files: assets });
    assert.deepEqual(plan.moves.map((move) => move.to), assets.map((file) => `${assetPrefix.slice(1)}/${file}`));
    assert.deepEqual(plan.dropped, []);
  }
  // A similarly named corpus path is not a version asset.
  const ordinary = layoutPlan({ basePath: "/beta-docs", assetPrefix: "/beta-docs/@2.36", files: ["api/search-semantic-example/index.html"] });
  assert.equal(ordinary.moves[0].to, "beta-docs/api/search-semantic-example/index.html");
});

test("two files cannot land on the same destination", () => {
  assert.throws(
    () =>
      layoutPlan({
        basePath: "",
        assetPrefix: "/@2.36",
        files: ["api/search", "@2.36/api/search"],
      }),
    /collide/,
  );
});

test("content types follow the extension, with the search index as JSON", () => {
  assert.equal(contentTypeFor("admin/index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/@2.36/api/search"), "application/json; charset=utf-8");
  assert.equal(contentTypeFor("_next/static/chunks/a.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("images/logo.svg"), "image/svg+xml");
  assert.equal(contentTypeFor("fonts/x.woff2"), "font/woff2");
  assert.equal(contentTypeFor("weird.bin"), "application/octet-stream");
  assert.equal(contentTypeFor("beta-docs/@2.36/api/search-semantic/immutable/hash/wasm/ort.wasm"), "application/wasm");
  assert.equal(contentTypeFor("beta-docs/@2.36/api/search-semantic/immutable/hash/wasm/ort.mjs"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/@2.36/api/search-semantic/immutable/hash/vectors.f32"), "application/octet-stream");
});

test("deployed semantic search assets have WebAssembly CSP/MIME and separate mutable/immutable caches", async () => {
  const { readFile } = await import("node:fs/promises");
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const byKey = (rule) => Object.fromEntries(rule.headers.map((header) => [header.key, header.value]));
  const csp = byKey(config.headers.find((rule) => rule.source === "/(.*)"))["Content-Security-Policy"];
  assert.match(csp, /'wasm-unsafe-eval'/);
  assert.ok(!csp.includes("'unsafe-eval'"), "JavaScript string evaluation stays disabled");
  assert.equal(byKey(config.headers.find((rule) => rule.source.endsWith("search-semantic/manifest.json")))["Cache-Control"], "public, max-age=60");
  assert.equal(byKey(config.headers.find((rule) => rule.source.includes("search-semantic/immutable/")))["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(byKey(config.headers.find((rule) => rule.source.endsWith("\\.wasm")))["Content-Type"], "application/wasm");
  assert.equal(byKey(config.headers.find((rule) => rule.source.endsWith("\\.mjs")))["Content-Type"], "text/javascript; charset=utf-8");
});

test("assertSingleVersionSynced passes when the slug manifest has exactly the requested version", () => {
  assert.doesNotThrow(() => assertSingleVersionSynced({ 2.37: [] }, "2.37"));
});

test("assertSingleVersionSynced throws for the multi-version fixture corpus or a mismatched id", () => {
  assert.throws(
    () => assertSingleVersionSynced({ 0.2: [], 0.1: [], main: [] }, "2.37"),
    /expected the sync/,
  );
  assert.throws(() => assertSingleVersionSynced({ 0.1: [] }, "2.37"), /expected the sync/);
  assert.throws(() => assertSingleVersionSynced({}, "2.37"), /expected the sync/);
});

test("the publish index records every file with its hash and type", () => {
  const index = buildPublishIndex({
    engine: "0123456789abcdef0123456789abcdef01234567",
    entries: [{ path: "beta-docs/index.html", sha256: "a".repeat(64), bytes: 10 }],
  });
  assert.deepEqual(index, {
    version: 1,
    engine: "0123456789abcdef0123456789abcdef01234567",
    files: [
      {
        path: "beta-docs/index.html",
        sha256: "a".repeat(64),
        bytes: 10,
        contentType: "text/html; charset=utf-8",
      },
    ],
  });
  assert.throws(() => buildPublishIndex({ engine: "short", entries: [] }), /engine/);
});

test("the markdown twins and the llms index files are served as plain text", () => {
  assert.equal(contentTypeFor("beta-docs/@2.36/admin/users.md"), "text/markdown; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/index.md"), "text/markdown; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/@2.36/llms.txt"), "text/plain; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/@2.36/llms-full.txt"), "text/plain; charset=utf-8");
});

test("a build publishes only its own version's plain-text files", () => {
  // Non-root build: the export root's llms paths are the 404-bodied fillers the
  // static export forces, and no request from the archive can reach them.
  const nonRoot = layoutPlan({
    basePath: "/beta-docs",
    assetPrefix: "/beta-docs/@0.1",
    files: [
      "@0.1/llms.txt",
      "@0.1/llms.mdx/index.md",
      "llms.txt",
      "llms-full.txt",
      "llms.mdx/index.md",
      "index.html",
    ],
  });
  assert.deepEqual(nonRoot.dropped, ["llms.txt", "llms-full.txt", "llms.mdx/index.md"]);
  assert.deepEqual(
    nonRoot.moves.map((m) => m.to),
    ["beta-docs/@0.1/llms.txt", "beta-docs/@0.1/index.md", "beta-docs/index.html"],
  );
  // Root build: the `@<id>` copies duplicate files already served at the base
  // path, so only the base path's own are published.
  const root = layoutPlan({
    basePath: "/beta-docs",
    assetPrefix: "/beta-docs",
    files: [
      "@0.2/llms.txt",
      "@0.2/llms-full.txt",
      "@0.2/llms.mdx/index.md",
      "llms.txt",
      "llms.mdx/admin.md",
    ],
  });
  assert.deepEqual(root.dropped, ["@0.2/llms.txt", "@0.2/llms-full.txt", "@0.2/llms.mdx/index.md"]);
  assert.deepEqual(
    root.moves.map((m) => m.to),
    ["beta-docs/llms.txt", "beta-docs/admin.md"],
  );
});

test("the same files are dropped when the build already relocated its twins", () => {
  // The build relocates before the layout runs, so this is the shape the
  // publisher actually hands `layoutPlan`: a twin arrives as a `.md` file at
  // its page URL, and the other version's copies must still be recognised.
  const plan = layoutPlan({
    basePath: "/beta-docs",
    assetPrefix: "/beta-docs",
    files: ["@0.2/index.md", "@0.2/llms.txt", "index.md", "admin/users.md", "llms.txt"],
  });
  assert.deepEqual(plan.dropped, ["@0.2/index.md", "@0.2/llms.txt"]);
  assert.deepEqual(
    plan.moves.map((m) => m.to),
    ["beta-docs/index.md", "beta-docs/admin/users.md", "beta-docs/llms.txt"],
  );
});

test("the markdown twins and llms index files lay out under the page prefix, not the asset prefix", () => {
  const plan = layoutPlan({
    basePath: "/beta-docs",
    assetPrefix: "/beta-docs/@2.36",
    files: [
      "@2.36/llms.mdx/admin/users.md",
      "@2.36/llms.txt",
      "@2.36/llms-full.txt",
      "_next/static/chunks/a.js",
    ],
  });
  assert.deepEqual(plan.moves, [
    { from: "@2.36/llms.mdx/admin/users.md", to: "beta-docs/@2.36/admin/users.md" },
    { from: "@2.36/llms.txt", to: "beta-docs/@2.36/llms.txt" },
    { from: "@2.36/llms-full.txt", to: "beta-docs/@2.36/llms-full.txt" },
    { from: "_next/static/chunks/a.js", to: "beta-docs/@2.36/_next/static/chunks/a.js" },
  ]);
});

test("the root version's own alias copies of the plain-text channel are dropped", () => {
  // `createVersionedLlmsRoutes` emits these unconditionally so the prefixed
  // routes are never empty under `output: "export"`. The stitch drops them:
  // they duplicate the root files byte for byte, under a prefix whose page
  // URLs all 404 because the root version is laid out at the root.
  const exported = [
    "index.html",
    "llms.txt",
    "llms-full.txt",
    "llms.mdx/index.md",
    "llms.mdx/admin.md",
    "@0.2/llms.txt",
    "@0.2/llms-full.txt",
    "@0.2/llms.mdx/index.md",
    "@0.1/llms.txt",
    "@0.1/llms.mdx/admin.md",
    "@0.1/admin/index.html",
  ];
  assert.deepEqual(aliasPlainTextPaths(exported, "0.2"), [
    "@0.2/llms.txt",
    "@0.2/llms-full.txt",
    "@0.2/llms.mdx/index.md",
  ]);
  // Another version's real files, and the root's own, are never touched.
  assert.deepEqual(aliasPlainTextPaths(exported, "0.3"), []);
  for (const file of aliasPlainTextPaths(exported, "0.2")) {
    assert.ok(!file.startsWith("@0.1/"), `${file} belongs to another version`);
  }
});

test("a version id that prefixes another is not matched by mistake", () => {
  // `@2.3` must not sweep `@2.36`'s files: the alias is a whole segment.
  const exported = ["@2.3/llms.txt", "@2.36/llms.txt", "@2.36/llms.mdx/index.md"];
  assert.deepEqual(aliasPlainTextPaths(exported, "2.3"), ["@2.3/llms.txt"]);
});

test("relocating a twin drops the staging segment and keeps everything else", () => {
  assert.deepEqual(
    markdownTwinRelocations([
      "index.html",
      "llms.mdx/index.md",
      "llms.mdx/admin.md",
      "llms.mdx/admin/users.md",
      "@2.36/llms.mdx/index.md",
      "@2.36/llms.mdx/admin/users/roles.md",
      "llms.txt",
      "images/logo.svg",
    ]),
    [
      { from: "llms.mdx/index.md", to: "index.md" },
      { from: "llms.mdx/admin.md", to: "admin.md" },
      { from: "llms.mdx/admin/users.md", to: "admin/users.md" },
      { from: "@2.36/llms.mdx/index.md", to: "@2.36/index.md" },
      { from: "@2.36/llms.mdx/admin/users/roles.md", to: "@2.36/admin/users/roles.md" },
    ],
  );
  // Already relocated, or not a twin at all: nothing to do.
  assert.deepEqual(markdownTwinRelocations(["admin/users.md", "404.html"]), []);
});

test("a twin refuses to move onto a file the export already holds", () => {
  assert.throws(
    () => markdownTwinRelocations(["admin/users.md", "llms.mdx/admin/users.md"]),
    /collides/,
  );
});

test("the relocation empties the staging directory on disk", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "twin-relocation-"));
  try {
    for (const file of [
      "index.html",
      "admin/users/index.html",
      "llms.mdx/index.md",
      "llms.mdx/admin/users.md",
      "@2.36/llms.mdx/index.md",
    ]) {
      await mkdir(path.join(dir, path.dirname(file)), { recursive: true });
      await writeFile(path.join(dir, file), file);
    }
    assert.equal(await relocateMarkdownTwins(dir), 3);
    const left = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
      .sort();
    assert.deepEqual(left, [
      path.join("@2.36", "index.md"),
      path.join("admin", "users.md"),
      path.join("admin", "users", "index.html"),
      "index.html",
      "index.md",
    ]);
    // The staging directories go with their files: nothing publishes them.
    const dirs = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    assert.ok(!dirs.includes("llms.mdx"), "no staging directory is left behind");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("only a .md file is a twin; anything else under the staging segment stays put", () => {
  assert.equal(relocatedTwinPath("llms.mdx/index.html"), undefined);
  assert.equal(relocatedTwinPath("admin/llms.mdx/index.html"), undefined);
  assert.deepEqual(markdownTwinRelocations(["llms.mdx/index.html", "llms.mdx/index.md"]), [
    { from: "llms.mdx/index.md", to: "index.md" },
  ]);
});

test("the relocation refuses to remove a staging directory that holds a non-twin", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "twin-relocation-"));
  try {
    for (const file of ["llms.mdx/index.md", "llms.mdx/stray/index.html"]) {
      await mkdir(path.join(dir, path.dirname(file)), { recursive: true });
      await writeFile(path.join(dir, file), file);
    }
    await assert.rejects(relocateMarkdownTwins(dir), /not a markdown twin/);
    // The twin moved, the stray file survived, and the directory is intact.
    const left = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
      .sort();
    assert.deepEqual(left, ["index.md", path.join("llms.mdx", "stray", "index.html")]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a staging directory with no twin in it is still refused, not published", async () => {
  // The gap a moves-derived staging set leaves open: with nothing to relocate
  // there is no move to learn the directory from, so the step neither empties
  // it nor refuses it and `llms.mdx/` ships. Two staging directories, so the
  // one carrying a twin cannot mask the one that does not.
  const dir = await mkdtemp(path.join(tmpdir(), "twin-relocation-"));
  try {
    for (const file of ["llms.mdx/index.md", "@2.36/llms.mdx/unexpected.json"]) {
      await mkdir(path.join(dir, path.dirname(file)), { recursive: true });
      await writeFile(path.join(dir, file), file);
    }
    await assert.rejects(relocateMarkdownTwins(dir), /@2.36\/llms.mdx\/ holds a file/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an empty staging directory is removed rather than published", async () => {
  // A staging directory the routes emitted nothing into: there is no move to
  // derive it from, and leaving it behind would publish `llms.mdx/`.
  const dir = await mkdtemp(path.join(tmpdir(), "twin-relocation-"));
  try {
    await mkdir(path.join(dir, "@2.36", "llms.mdx", "admin"), { recursive: true });
    await mkdir(path.join(dir, "llms.mdx"), { recursive: true });
    await writeFile(path.join(dir, "llms.mdx", "index.md"), "root twin");
    assert.equal(await relocateMarkdownTwins(dir), 1);
    const dirs = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    assert.ok(!dirs.includes("llms.mdx"), "no staging directory survives");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the .md extension identifies a twin only while images cannot be .md", async () => {
  // `isPlainTextChannel` treats any `.md` file as part of the plain-text
  // channel, and `layoutPlan` drops the ones outside the build's own version
  // prefix. That is only safe while no other corpus file can reach the export
  // as `.md`: the sync step copies images and nothing else into `public/`.
  // Admitting `.md` as an image extension would silently drop a real asset,
  // so the two are pinned together here rather than left to be discovered.
  const { IMAGE_EXTENSIONS } = await import("@coder/docs-config");
  assert.ok(!IMAGE_EXTENSIONS.includes(".md"), "no image extension may be .md");
  assert.ok(!IMAGE_EXTENSIONS.some((ext) => ext.endsWith(".md")), IMAGE_EXTENSIONS.join(","));
});
