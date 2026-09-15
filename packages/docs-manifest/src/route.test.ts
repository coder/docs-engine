import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { MAINLINE_KEY, lineKey, parseManifestItems } from "./items.js";
import { normalizeRouterBasePath, objectPath, resolveRoute } from "./route.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems(fixtureItems);

test("root paths go to the mainline deployment unchanged", () => {
  assert.deepEqual(resolveRoute("/", manifest), { deployment: DEPLOYMENT, path: "/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/admin/users/", manifest), { deployment: DEPLOYMENT, path: "/admin/users/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/_next/static/chunks/app.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/_next/static/chunks/app.js",
    versionId: "2.37",
  });
});

test("the mainline id prefix is stripped because that deployment is built at the root", () => {
  assert.deepEqual(resolveRoute("/@2.37/admin/users/", manifest), { deployment: DEPLOYMENT, path: "/admin/users/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/@2.37", manifest), { deployment: DEPLOYMENT, path: "/", versionId: "2.37" });
});

test("other lines, tags, and main keep their prefix", () => {
  assert.deepEqual(resolveRoute("/@2.36/admin/", manifest), { deployment: DEPLOYMENT, path: "/@2.36/admin/", versionId: "2.36" });
  assert.deepEqual(resolveRoute("/@2.36.4/_next/static/x.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/@2.36.4/_next/static/x.js",
    versionId: "2.36.4",
  });
  assert.deepEqual(resolveRoute("/@main/", manifest), { deployment: DEPLOYMENT, path: "/@main/", versionId: "main" });
});

test("unknown ids and a manifest without a mainline resolve to null", () => {
  assert.equal(resolveRoute("/@2.99/admin/", manifest), null);
  assert.equal(resolveRoute("/@/admin/", manifest), null);
  const { [MAINLINE_KEY]: _mainline, ...withoutMainline } = fixtureItems;
  const noMainline = parseManifestItems(withoutMainline);
  assert.equal(resolveRoute("/admin/", noMainline), null);
  assert.deepEqual(resolveRoute("/@2.36/admin/", noMainline)?.versionId, "2.36");
});

test("a mainline that names a missing line resolves to null rather than a wrong deployment", () => {
  const dangling = parseManifestItems({ ...fixtureItems, [MAINLINE_KEY]: "2.40" });
  assert.equal(resolveRoute("/admin/", dangling), null);
});

test("percent-encoded ids are decoded before matching", () => {
  assert.equal(resolveRoute("/%402.36/admin/", manifest)?.versionId, "2.36");
});

test("an undecodable first segment falls back to the mainline deployment unchanged", () => {
  assert.deepEqual(resolveRoute("/50%off/index.html", manifest), {
    deployment: DEPLOYMENT,
    path: "/50%off/index.html",
    versionId: "2.37",
  });
});

test("a base path is stripped for matching and kept in the forwarded path", () => {
  const options = { basePath: "/beta-docs" };
  assert.deepEqual(resolveRoute("/beta-docs/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@2.36/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36/admin/",
    versionId: "2.36",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@2.37/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs", manifest, options)?.path, "/beta-docs/");
  assert.equal(resolveRoute("/admin/", manifest, options), null);
  assert.equal(resolveRoute("/beta-docsx/admin/", manifest, options), null);
});

test("a protocol-relative or backslash-carrying pathname resolves to null", () => {
  assert.equal(resolveRoute("//evil.example/x", manifest), null);
  assert.equal(resolveRoute("///evil.example/x", manifest), null);
  assert.equal(resolveRoute("/\\evil.example/x", manifest), null);
  assert.equal(resolveRoute("//evil.example:8080/x", manifest), null);
  assert.equal(resolveRoute("/@2.37//evil.example/x", manifest), null);
});

test("normalizeRouterBasePath accepts empty and single-segment paths only", () => {
  assert.equal(normalizeRouterBasePath(undefined), "");
  assert.equal(normalizeRouterBasePath(""), "");
  assert.equal(normalizeRouterBasePath("/beta-docs"), "/beta-docs");
  assert.equal(normalizeRouterBasePath("/beta-docs/"), "/beta-docs");
  assert.throws(() => normalizeRouterBasePath("beta-docs"), /leading slash/);
  assert.throws(() => normalizeRouterBasePath("/a//b"), /empty segment/);
  assert.throws(() => normalizeRouterBasePath("/a?x"), /query/);
});

test("normalizeRouterBasePath rejects traversal segments, percent-encoded or not", () => {
  for (const value of [
    "/..",
    "/.",
    "/a/../b",
    "/a/./b",
    "/a/..",
    "/%2e%2e",
    "/%2E%2E/b",
    "/a/%2e./b",
    "/a/.%2E/b",
    // An encoded separator escapes the prefix just as well, once something
    // downstream decodes it: the same set the router rejects in a request path.
    "/beta-docs/..%2f..%2f",
    "/beta-docs/..%2F",
    "/a/%5c../b",
    "/a/..%5C",
  ]) {
    assert.throws(() => normalizeRouterBasePath(value), /traversal segment/, `accepted ${value}`);
  }
  // A dot inside a segment is an ordinary character.
  assert.equal(normalizeRouterBasePath("/docs.beta/v2"), "/docs.beta/v2");
  assert.equal(normalizeRouterBasePath("/...."), "/....");
});

test("a deployment prefix is preserved in the resolution", () => {
  const prefixed = "https://store.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const item = { ...(fixtureItems[lineKey("2.36")] as Record<string, unknown>), deployment: prefixed };
  const manifest = parseManifestItems({ ...fixtureItems, [lineKey("2.36")]: item });
  assert.deepEqual(resolveRoute("/@2.36/admin/", manifest), { deployment: prefixed, path: "/@2.36/admin/", versionId: "2.36" });
});

test("objectPath maps directories to index.html, redirects bare page paths, and leaves files alone", () => {
  assert.deepEqual(objectPath("/"), { kind: "object", key: "index.html" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin/"), { kind: "object", key: "beta-docs/@2.36/admin/index.html" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin"), { kind: "redirect", location: "/beta-docs/@2.36/admin/" });
  assert.deepEqual(objectPath("/beta-docs/_next/static/chunks/a.js"), { kind: "object", key: "beta-docs/_next/static/chunks/a.js" });
  assert.deepEqual(objectPath("/beta-docs/api/search"), { kind: "object", key: "beta-docs/api/search" });
  assert.deepEqual(objectPath("/beta-docs/admin/index.txt"), { kind: "object", key: "beta-docs/admin/index.txt" });
});

test("objectPath treats everything under an llms.mdx directory as a file", () => {
  // The per-page markdown twins are a plain-text channel: a request for one
  // must resolve to an object, never to the directory redirect a page gets.
  assert.deepEqual(objectPath("/llms.mdx/index.md"), { kind: "object", key: "llms.mdx/index.md" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/llms.mdx/admin/users.md"), { kind: "object", key: "beta-docs/@2.36/llms.mdx/admin/users.md" });
  // Extensionless, the shape fumadocs' own convention uses: still a file, so
  // such a request 404s where it is unpublished instead of being redirected to
  // a directory that cannot exist.
  assert.deepEqual(objectPath("/beta-docs/@2.36/llms.mdx/admin"), { kind: "object", key: "beta-docs/@2.36/llms.mdx/admin" });
  assert.deepEqual(objectPath("/beta-docs/llms.txt"), { kind: "object", key: "beta-docs/llms.txt" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/llms-full.txt"), { kind: "object", key: "beta-docs/@2.36/llms-full.txt" });
  // Only an `llms.mdx` DIRECTORY segment counts; an ordinary page path is
  // still a directory redirect.
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin"), { kind: "redirect", location: "/beta-docs/@2.36/admin/" });
});
