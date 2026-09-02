import assert from "node:assert/strict";
import test from "node:test";
import { MAX_MANIFEST_DEPTH, parseManifest } from "./manifest.js";

// A routes array nested `depth` levels deep via `children`.
function nestedRoutes(depth: number): unknown[] {
  let node: Record<string, unknown> = { title: "leaf" };
  for (let i = 1; i < depth; i++) {
    node = { title: `level ${depth - i}`, children: [node] };
  }
  return [node];
}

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

test("parseManifest accepts nesting up to the depth cap", () => {
  const manifest = parseManifest({ versions: [], routes: nestedRoutes(MAX_MANIFEST_DEPTH) });
  assert.equal(manifest.routes[0]?.title, "level 1");
});

test("parseManifest rejects nesting past the depth cap with an attributed error", () => {
  assert.throws(
    () => parseManifest({ versions: [], routes: nestedRoutes(MAX_MANIFEST_DEPTH + 1) }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /invalid manifest\.json/);
      assert.match(err.message, /routes\[0\](\.children\[0\])+/);
      assert.match(err.message, new RegExp(`deeper than ${MAX_MANIFEST_DEPTH} levels`));
      return true;
    },
  );
});

test("parseManifest fails a pathologically deep tree attributed, not with a RangeError", () => {
  // Deep enough that zod's recursive descent (or any recursive walk) would
  // stack-overflow with a bare RangeError escaping safeParse; the iterative
  // pre-parse cap must reject it first with the attributed message.
  assert.throws(
    () => parseManifest({ versions: [], routes: nestedRoutes(5000) }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(!(err instanceof RangeError));
      assert.match(err.message, /invalid manifest\.json/);
      return true;
    },
  );
});
