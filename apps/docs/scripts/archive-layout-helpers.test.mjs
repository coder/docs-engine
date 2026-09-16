import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aliasPlainTextPaths,
  assertSingleVersionSynced,
  buildPublishIndex,
  contentTypeFor,
  layoutPlan,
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
  assert.equal(
    contentTypeFor("beta-docs/@2.36/llms.mdx/admin/users.md"),
    "text/markdown; charset=utf-8",
  );
  assert.equal(contentTypeFor("beta-docs/llms.mdx/index.md"), "text/markdown; charset=utf-8");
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
    ["beta-docs/@0.1/llms.txt", "beta-docs/@0.1/llms.mdx/index.md", "beta-docs/index.html"],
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
    ["beta-docs/llms.txt", "beta-docs/llms.mdx/admin.md"],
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
    { from: "@2.36/llms.mdx/admin/users.md", to: "beta-docs/@2.36/llms.mdx/admin/users.md" },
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
