import assert from "node:assert/strict";
import test from "node:test";
import { parseManifest } from "./manifest.js";

test("parseManifest keeps versions and the nested route tree", () => {
  const manifest = parseManifest({
    versions: ["main"],
    routes: [
      {
        title: "About",
        description: "Coder overview.",
        path: "./README.md",
        icon_path: "./images/icons/home.svg",
        state: ["premium"],
        children: [{ title: "Screenshots", path: "./about/screenshots.md" }],
      },
    ],
  });
  assert.deepEqual(manifest.versions, ["main"]);
  assert.equal(manifest.routes[0]?.title, "About");
  assert.equal(manifest.routes[0]?.icon_path, "./images/icons/home.svg");
  assert.deepEqual(manifest.routes[0]?.state, ["premium"]);
  assert.equal(manifest.routes[0]?.children?.[0]?.path, "./about/screenshots.md");
});

test("parseManifest drops unknown keys", () => {
  const manifest = parseManifest({
    versions: [],
    routes: [{ title: "Grouping", extra: "ignored" }],
  });
  const node = manifest.routes[0];
  assert(node);
  assert.equal(node.title, "Grouping");
  assert.equal(Object.hasOwn(node, "extra"), false);
});

test("parseManifest rejects malformed input", () => {
  assert.throws(() => parseManifest("nope"));
  assert.throws(() => parseManifest({ routes: [] }));
  assert.throws(() => parseManifest({ versions: "main", routes: [] }));
  assert.throws(() => parseManifest({ versions: [], routes: "no" }));
  assert.throws(() => parseManifest({ versions: [], routes: [{ path: "./x.md" }] }));
  assert.throws(() => parseManifest({ versions: [], routes: [{ title: 1 }] }));
  assert.throws(() => parseManifest({ versions: [], routes: [{ title: "x", state: "premium" }] }));
  assert.throws(() => parseManifest({ versions: [], routes: [{ title: "x", state: [1] }] }));
});
