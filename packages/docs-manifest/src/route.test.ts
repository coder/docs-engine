import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems, withLayout } from "./test-fixtures.js";
import { CANONICAL_LAYOUT } from "./version-segment.js";
import { MAINLINE_KEY, lineKey, parseManifestItems, tagKey } from "./items.js";
import {
  classicVersionRedirect,
  couldBeArchiveObject,
  normalizeRouterBasePath,
  objectPath,
  namesDegradedVersion,
  resolveRoute,
} from "./route.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems(fixtureItems);

test("root paths go to the mainline deployment unchanged", () => {
  assert.deepEqual(resolveRoute("/", manifest), {
    deployment: DEPLOYMENT,
    path: "/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/admin/users/", manifest), {
    deployment: DEPLOYMENT,
    path: "/admin/users/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/_next/static/chunks/app.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/_next/static/chunks/app.js",
    versionId: "2.37",
  });
});

test("the mainline id prefix is stripped because that deployment is built at the root", () => {
  assert.deepEqual(resolveRoute("/@2.37/admin/users/", manifest), {
    deployment: DEPLOYMENT,
    path: "/admin/users/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/@2.37", manifest), {
    deployment: DEPLOYMENT,
    path: "/",
    versionId: "2.37",
  });
});

test("other lines, tags, and main keep their prefix", () => {
  assert.deepEqual(resolveRoute("/@2.36/admin/", manifest), {
    deployment: DEPLOYMENT,
    path: "/@2.36/admin/",
    versionId: "2.36",
  });
  assert.deepEqual(resolveRoute("/@2.36.4/_next/static/x.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/@2.36.4/_next/static/x.js",
    versionId: "2.36.4",
  });
  assert.deepEqual(resolveRoute("/@main/", manifest), {
    deployment: DEPLOYMENT,
    path: "/@main/",
    versionId: "main",
  });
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

test("a percent-encoded version segment does not serve a version", () => {
  assert.equal(resolveRoute("/%402.36/admin/", manifest), null);
  assert.equal(resolveRoute("/@2.36/admin/", manifest)?.versionId, "2.36");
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
  const prefixed =
    "https://store.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const item = {
    ...(fixtureItems[lineKey("2.36")] as Record<string, unknown>),
    deployment: prefixed,
  };
  const prefixedManifest = parseManifestItems({ ...fixtureItems, [lineKey("2.36")]: item });
  assert.deepEqual(resolveRoute("/@2.36/admin/", prefixedManifest), {
    deployment: prefixed,
    path: "/@2.36/admin/",
    versionId: "2.36",
  });
});

test("objectPath maps directories and bare page paths to index.html, and leaves files alone", () => {
  assert.deepEqual(objectPath("/"), { kind: "object", key: "index.html" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin/"), {
    kind: "object",
    key: "beta-docs/@2.36/admin/index.html",
  });
  // A bare page path is the same page, served directly: the proxy in front
  // strips trailing slashes, so a redirect to the slash form would loop.
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin"), {
    kind: "object",
    key: "beta-docs/@2.36/admin/index.html",
  });
  // The bare version root is a page too, although its segment carries dots:
  // a line id, a tag id, or main. Only a version segment can, since slugs
  // never do, so the dot test yields to the version sigil.
  assert.deepEqual(objectPath("/beta-docs/@2.36"), {
    kind: "object",
    key: "beta-docs/@2.36/index.html",
  });
  assert.deepEqual(objectPath("/beta-docs/@2.36.4"), {
    kind: "object",
    key: "beta-docs/@2.36.4/index.html",
  });
  assert.deepEqual(objectPath("/@main"), { kind: "object", key: "@main/index.html" });
  assert.deepEqual(objectPath("/beta-docs/_next/static/chunks/a.js"), {
    kind: "object",
    key: "beta-docs/_next/static/chunks/a.js",
  });
  assert.deepEqual(objectPath("/beta-docs/api/search"), {
    kind: "object",
    key: "beta-docs/api/search",
  });
  assert.deepEqual(objectPath("/beta-docs/admin/index.txt"), {
    kind: "object",
    key: "beta-docs/admin/index.txt",
  });
});

test("objectPath maps a page's markdown twin to itself, and the page beside it to its directory", () => {
  // The per-page markdown twins are a plain-text channel: a request for one
  // must resolve to the twin object, never to the page's directory.
  // Each is the page's own path with `.md` in place of the trailing slash, so
  // the extension rule above already covers it.
  assert.deepEqual(objectPath("/index.md"), { kind: "object", key: "index.md" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin/users.md"), {
    kind: "object",
    key: "beta-docs/@2.36/admin/users.md",
  });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin.md"), {
    kind: "object",
    key: "beta-docs/@2.36/admin.md",
  });
  assert.deepEqual(objectPath("/beta-docs/llms.txt"), {
    kind: "object",
    key: "beta-docs/llms.txt",
  });
  assert.deepEqual(objectPath("/beta-docs/@2.36/llms-full.txt"), {
    kind: "object",
    key: "beta-docs/@2.36/llms-full.txt",
  });
  // The page the twin is a copy of is its directory's index.
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin"), {
    kind: "object",
    key: "beta-docs/@2.36/admin/index.html",
  });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin/users"), {
    kind: "object",
    key: "beta-docs/@2.36/admin/users/index.html",
  });
});

const BASE = { basePath: "/beta-docs" };

test("the mainline serves at its v-prefix and at the root alike, with no redirect", () => {
  assert.deepEqual(resolveRoute("/beta-docs/v2.37/admin/users/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/users/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs/admin/users/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/users/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs/v2.37", manifest, BASE)?.path, "/beta-docs/");
});

test("the canonical line, tag, and main forms serve from the @<id> prefix the archives use today", () => {
  assert.deepEqual(resolveRoute("/beta-docs/v2.36/admin/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36/admin/",
    versionId: "2.36",
  });
  assert.deepEqual(resolveRoute("/beta-docs/v2.36", manifest, BASE)?.path, "/beta-docs/@2.36");
  assert.deepEqual(resolveRoute("/beta-docs/@v2.36.4/_next/static/x.js", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36.4/_next/static/x.js",
    versionId: "2.36.4",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@main/admin/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@main/admin/",
    versionId: "main",
  });
});

test("the classic-only forms are not served yet, so they resolve to null", () => {
  for (const path of [
    "/beta-docs/@v2.36/admin/users",
    "/beta-docs/@v2.37/admin",
    "/beta-docs/@v2.36",
    "/beta-docs/@release%2F2.36/admin/",
    "/beta-docs/@release%2f2.37/admin/",
  ]) {
    assert.equal(resolveRoute(path, manifest, BASE), null, path);
  }
});

test("beta's old @<id> forms keep serving, since published pages still link to them", () => {
  assert.deepEqual(resolveRoute("/beta-docs/@2.36/admin/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36/admin/",
    versionId: "2.36",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@2.36.4/admin/", manifest, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36.4/admin/",
    versionId: "2.36.4",
  });
});

test("an unknown version in any form resolves to null", () => {
  for (const segment of [
    "v2.99",
    "@v2.99",
    "@v2.99.1",
    "@2.99",
    "@2.99.1",
    "@release%2F2.99",
    "@release%2F2.36.4",
  ]) {
    assert.equal(resolveRoute(`/beta-docs/${segment}/admin/`, manifest, BASE), null, segment);
  }
});

test("a first segment that only resembles a version is a mainline page path, never a version", () => {
  for (const segment of ["v2.36.4", "V2.36", "v2.36x", "v2", "vmain"]) {
    assert.deepEqual(
      resolveRoute(`/beta-docs/${segment}/admin/`, manifest, BASE),
      { deployment: DEPLOYMENT, path: `/beta-docs/${segment}/admin/`, versionId: "2.37" },
      segment,
    );
  }
});

test("encoded tricks in a version segment never resolve outside a version's own tree", () => {
  // A dot or slash smuggled in encoded form is left for the unsafe-segment check.
  assert.equal(
    resolveRoute("/beta-docs/v2.36%2F../admin/", manifest, BASE)?.path,
    "/beta-docs/v2.36%2F../admin/",
  );
  assert.equal(resolveRoute("/beta-docs/v2.36%2F../admin/", manifest, BASE)?.versionId, "2.37");
  assert.equal(resolveRoute("/beta-docs/%2E%2E/admin/", manifest, BASE)?.versionId, "2.37");
  assert.equal(resolveRoute("/beta-docs/@v2.36.4%00/admin/", manifest, BASE), null);
  assert.equal(resolveRoute("/beta-docs/@release%2F..%2F2.36/admin/", manifest, BASE), null);
  assert.equal(resolveRoute("/beta-docs/@release%2F2.36%2F../admin/", manifest, BASE), null);
  assert.equal(resolveRoute("/beta-docs/@v2.36%2F..%2F2.36.4/", manifest, BASE), null);
  // A version segment that is unsafe as written is rejected, though it decodes to a known id.
  for (const segment of ["v2%2E36", "%402%2E36", "@2%2e36", "@v2%2E36.4"]) {
    assert.equal(resolveRoute(`/beta-docs/${segment}/admin/`, manifest, BASE), null, segment);
  }
  // So is an encoded alias with no encoded dot or separator: only a literally written version serves.
  for (const segment of ["%40main", "%402.36", "%762.36", "v%32.36", "%40v2.36.4"]) {
    assert.equal(resolveRoute(`/beta-docs/${segment}/admin/`, manifest, BASE), null, segment);
  }
  // Ordinary encoded page paths are not version segments and still resolve.
  for (const path of ["caf%C3%A9/", "50%25off/", "v2.36/caf%C3%A9/"]) {
    assert.notEqual(resolveRoute(`/beta-docs/${path}`, manifest, BASE), null, path);
  }
  assert.equal(resolveRoute("/beta-docs/v2.36//evil.example/x", manifest, BASE), null);
  assert.equal(resolveRoute("/beta-docs/@v2.36//evil.example/x", manifest, BASE), null);
});

test("objectPath treats a terminal v<line> segment as a page, like a terminal @ segment", () => {
  assert.deepEqual(objectPath("/beta-docs/v2.38"), {
    kind: "object",
    key: "beta-docs/v2.38/index.html",
  });
  assert.deepEqual(objectPath("/beta-docs/v2.38/admin.md"), {
    kind: "object",
    key: "beta-docs/v2.38/admin.md",
  });
  assert.deepEqual(objectPath("/beta-docs/v2.38.1"), {
    kind: "object",
    key: "beta-docs/v2.38.1",
  });
  assert.deepEqual(objectPath("/beta-docs/favicon.v2.38"), {
    kind: "object",
    key: "beta-docs/favicon.v2.38",
  });
});

const migrated = parseManifestItems(withLayout(CANONICAL_LAYOUT));

test("an entry that records the canonical layout is read from its canonical segment", () => {
  assert.deepEqual(resolveRoute("/beta-docs/v2.36/admin/", migrated, BASE), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/v2.36/admin/",
    versionId: "2.36",
  });
  assert.equal(
    resolveRoute("/beta-docs/@v2.36.4/_next/static/x.js", migrated, BASE)?.path,
    "/beta-docs/@v2.36.4/_next/static/x.js",
  );
  assert.equal(resolveRoute("/beta-docs/@main/", migrated, BASE)?.path, "/beta-docs/@main/");
  assert.equal(resolveRoute("/beta-docs/v2.37/admin/", migrated, BASE)?.path, "/beta-docs/admin/");
  assert.equal(resolveRoute("/beta-docs/admin/", migrated, BASE)?.path, "/beta-docs/admin/");
});

test("during the republish each entry is read from the layout it records", () => {
  const mixed = parseManifestItems(withLayout(CANONICAL_LAYOUT, (key) => key !== lineKey("2.36")));
  assert.equal(
    resolveRoute("/beta-docs/v2.36/admin/", mixed, BASE)?.path,
    "/beta-docs/@2.36/admin/",
  );
  assert.equal(
    resolveRoute("/beta-docs/@v2.36.4/admin/", mixed, BASE)?.path,
    "/beta-docs/@v2.36.4/admin/",
  );
  // Pages not yet rebuilt still link to the old forms, which read each entry's own layout.
  assert.equal(
    resolveRoute("/beta-docs/@2.36/admin/", mixed, BASE)?.path,
    "/beta-docs/@2.36/admin/",
  );
  assert.equal(
    resolveRoute("/beta-docs/@2.36.4/admin/", mixed, BASE)?.path,
    "/beta-docs/@v2.36.4/admin/",
  );
  assert.equal(resolveRoute("/beta-docs/@2.37/admin/", mixed, BASE)?.path, "/beta-docs/admin/");
});

test("once every entry records the canonical layout, the old beta forms resolve to null", () => {
  for (const path of [
    "/beta-docs/@2.36/admin/",
    "/beta-docs/@2.36",
    "/beta-docs/@2.36.4/admin/",
    "/beta-docs/@2.37/admin/",
  ]) {
    assert.equal(resolveRoute(path, migrated, BASE), null, path);
  }
});

test("a classic-only version form names the canonical path of its line", () => {
  const options = { basePath: "/beta-docs" };
  const cases: Array<[string, string]> = [
    ["/beta-docs/@v2.36/admin/users", "/beta-docs/v2.36/admin/users"],
    ["/beta-docs/@v2.36/admin/users/", "/beta-docs/v2.36/admin/users/"],
    ["/beta-docs/@v2.36", "/beta-docs/v2.36"],
    ["/beta-docs/@v2.36/", "/beta-docs/v2.36/"],
    ["/beta-docs/@v2.37/admin", "/beta-docs/v2.37/admin"],
    ["/beta-docs/@release%2F2.36/admin", "/beta-docs/v2.36/admin"],
    ["/beta-docs/@release%2f2.36/admin", "/beta-docs/v2.36/admin"],
    ["/beta-docs/@release%2F2.36", "/beta-docs/v2.36"],
    ["/beta-docs/@release/2.36/admin", "/beta-docs/v2.36/admin"],
    ["/beta-docs/@release/2.36", "/beta-docs/v2.36"],
    ["/beta-docs/@v2.36/50%25off", "/beta-docs/v2.36/50%25off"],
  ];
  for (const [from, to] of cases) {
    assert.equal(classicVersionRedirect(from, manifest, options), to, from);
  }
  assert.equal(classicVersionRedirect("/@v2.36/admin", manifest), "/v2.36/admin");
});

test("a canonical, old beta, unknown, or unsafe form names no classic redirect", () => {
  const options = { basePath: "/beta-docs" };
  for (const path of [
    "/beta-docs/admin",
    "/beta-docs/v2.36/admin",
    "/beta-docs/@v2.36.4/admin",
    "/beta-docs/@main/admin",
    "/beta-docs/@2.36/admin",
    "/beta-docs/@v2.99/admin",
    "/beta-docs/@release%2F2.99/admin",
    "/beta-docs/@release%2Fmain/admin",
    "/beta-docs/@release%2F2.36.4/admin",
    "/beta-docs/@vmain/admin",
    "/beta-docs/%40v2.36/admin",
    "/beta-docs/@v2%2E36/admin",
    "/beta-docs/@release%2F..%2F2.36/admin",
    "/beta-docs/@release%252F2.36/admin",
    "/beta-docs/@release/2.99/admin",
    "/beta-docs/@release/v2.36/admin",
    "/beta-docs/@release",
    "/beta-docs/@release/admin",
    "/beta-docs/@release/2.36/%2E%2E/x",
    "/beta-docs/@v2.36//evil.example",
    "/beta-docs/@v2.36/%2E%2E/x",
    "/beta-docs/@v2.36/..",
    "/beta-docs/@v2.36/a%2Fb",
    "/beta-docs/@v2.36/a%5Cb",
    "/beta-docs/@v2.36\\evil.example",
    "/@v2.36/admin",
    "/beta-docsx/@v2.36/admin",
  ]) {
    assert.equal(classicVersionRedirect(path, manifest, options), null, path);
  }
});

test("namesDegradedVersion is true only for a path under a version whose item was dropped", () => {
  const items = {
    ...fixtureItems,
    [lineKey("2.36")]: { ...(fixtureItems[lineKey("2.36")] as object), sha: "x" },
    [tagKey("2.36.4")]: { id: 1 },
    dev_main: { id: "main" },
  };
  const degraded = parseManifestItems(items, { onInvalidItem: () => {} });
  for (const path of [
    "/v2.36/admin/",
    "/@2.36/admin/",
    "/@2.36",
    "/@v2.36.4/x",
    "/@main/",
    "/beta-docs/@2.36/",
  ]) {
    const basePath = path.startsWith("/beta-docs") ? "/beta-docs" : "";
    assert.equal(namesDegradedVersion(path, degraded, { basePath }), true, path);
  }
  for (const path of ["/@2.37/admin/", "/admin/", "/@2.30/", "/"]) {
    assert.equal(namesDegradedVersion(path, degraded), false, path);
  }
});

test("couldBeArchiveObject refuses a dot-led segment anywhere and an extension the archive never holds", () => {
  for (const path of [
    "/docs/.env",
    "/docs/.env.production",
    "/docs/.aws/credentials",
    "/docs/.git/config",
    "/docs/.well-known/security.txt",
    "/docs/..../..../proc/self/environ",
    "/docs/v2.38/.env",
    "/docs/admin/.DS_Store",
    "/docs/wp-login.php",
    "/docs/@v2.38.1/x.php",
    "/docs/backup.sql",
    "/docs/config.PHP",
    "/docs/site.tar.gz",
    "/docs/install.sh",
  ]) {
    assert.equal(couldBeArchiveObject(path), false, path);
  }
});

test("couldBeArchiveObject admits pages and every kind of file an export holds", () => {
  for (const path of [
    "/docs",
    "/docs/",
    "/docs/admin",
    "/docs/admin/",
    "/docs/v2.38",
    "/docs/@v2.38.1/",
    "/docs/install/releases/esr-2.24-2.29-upgrade",
    "/docs/install/upgrade-2.24",
    "/docs/admin/users.md",
    "/docs/llms.txt",
    "/docs/admin/__next._tree.txt",
    "/docs/admin/__next.$oc$slug.__PAGE__.txt",
    "/docs/_next/static/chunks/app.js",
    "/docs/_next/static/css/app.css",
    "/docs/_next/static/media/geist.woff2",
    "/docs/_next/static/semantic-search/vectors.0123.i8",
    "/docs/api/search",
    "/docs/api/search-semantic/index.json",
    "/docs/sitemap.xml",
    "/docs/favicon-dark.svg",
    "/docs/v2.38/favicon.ico",
    "/docs/images/logo.PNG",
    "/docs/images/demo.mp4",
    "/docs/index.html",
  ]) {
    assert.equal(couldBeArchiveObject(path), true, path);
  }
});
