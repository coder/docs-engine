import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAssetPrefix, expectedPrefixes } from "./verify.mjs";

const line = (id, root) => ({ id, label: `v${id}`, ref: `release/${id}`, root });
const index = (...paths) => ({ files: paths.map((path) => ({ path, sha256: "a".repeat(64), bytes: 1 })) });

test("expected prefixes follow the plan and the base path", () => {
  assert.deepEqual(expectedPrefixes(line("2.36", false), "/beta-docs"), { pagePrefix: "beta-docs/@2.36", assetPrefix: "beta-docs/@2.36" });
  assert.deepEqual(expectedPrefixes(line("2.37", true), "/beta-docs"), { pagePrefix: "beta-docs", assetPrefix: "beta-docs" });
  assert.deepEqual(expectedPrefixes(line("2.36", false), ""), { pagePrefix: "@2.36", assetPrefix: "@2.36" });
  assert.deepEqual(expectedPrefixes(line("2.37", true), ""), { pagePrefix: "", assetPrefix: "" });
});

test("the asset check demands build output under the prefix the plan implies", () => {
  const assets = index("beta-docs/@2.36/index.html", "beta-docs/@2.36/_next/static/chunks/a.js");
  assert.deepEqual(checkAssetPrefix(assets, "beta-docs/@2.36"), { ok: true, expected: "beta-docs/@2.36/_next/static/" });
  // The failure this exists for: a layout that landed at the root while the
  // plan says the version lives under the base path and its own prefix. Every
  // other check in verify.mjs derives its keys from the same base path, so
  // only this one can tell the two apart.
  assert.deepEqual(checkAssetPrefix(index("index.html", "_next/static/chunks/a.js"), "beta-docs/@2.36"), {
    ok: false,
    expected: "beta-docs/@2.36/_next/static/",
  });
  // The root version's assets sit under the base path with no @id segment, so
  // a non-root layout does not satisfy the root plan either.
  assert.equal(checkAssetPrefix(index("beta-docs/@2.37/_next/static/chunks/a.js"), "beta-docs").ok, false);
  assert.equal(checkAssetPrefix(index("beta-docs/_next/static/chunks/a.js"), "beta-docs").ok, true);
  // A version with pages but no build output at all is never a real export.
  assert.equal(checkAssetPrefix(index("beta-docs/@2.36/index.html"), "beta-docs/@2.36").ok, false);
  // With no base path the root version's assets are bare.
  assert.equal(checkAssetPrefix(index("_next/static/chunks/a.js"), "").ok, true);
});
