import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildOutputConfig, staticOverrides } from "./build-output-helpers.mjs";

const headers = [
  {
    source: "/(.*)",
    headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ],
  },
  {
    source: "/(.*).svg",
    headers: [{ key: "Content-Security-Policy", value: "sandbox; frame-ancestors 'self'" }],
  },
];

test("buildOutputConfig is version 3 and carries the vercel.json headers as continue routes", () => {
  const config = buildOutputConfig({ headers, staticFiles: ["index.html", "404.html"] });
  assert.equal(config.version, 3);
  assert.deepEqual(config.routes[0], {
    src: "^/(.*)$",
    headers: {
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
    continue: true,
  });
  assert.deepEqual(config.routes[1], {
    src: "^/(.*).svg$",
    headers: { "Content-Security-Policy": "sandbox; frame-ancestors 'self'" },
    continue: true,
  });
});

test("buildOutputConfig serves directory indexes, adds trailing slashes, and falls back to 404.html", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html", "404.html"] });
  const filesystem = routes.findIndex((route) => route.handle === "filesystem");
  const error = routes.findIndex((route) => route.handle === "error");
  assert.ok(filesystem >= 0 && error > filesystem);
  // After a filesystem miss: a directory URL resolves to its index.html, and only
  // then does an extensionless path get redirected to add its trailing slash (the
  // export was built with trailingSlash: true, so every internal link carries one).
  // The redirect must come after the filesystem phase, or it would fire before a real
  // extensionless static file, such as the exported search index, is ever looked up.
  assert.deepEqual(routes.slice(filesystem + 1, error), [
    { src: "^/$", dest: "/index.html", check: true },
    { src: "^/(.+)/$", dest: "/$1/index.html", check: true },
    { src: "^/((?:[^/]+/)*[^/.]+)$", headers: { Location: "/$1/" }, status: 308 },
  ]);
  // In the error phase: everything else is the exported 404 page.
  assert.deepEqual(routes.slice(error + 1), [{ src: "^.*$", dest: "/404.html", status: 404 }]);
});

test("buildOutputConfig runs nothing but header routes before the filesystem phase", () => {
  // A route with a status or dest before `handle: filesystem` would short-circuit the
  // filesystem lookup, so an extensionless static file (the exported search index,
  // `api/search`) would never be found; only `continue: true` header routes may precede it.
  const { routes } = buildOutputConfig({ headers, staticFiles: ["index.html", "404.html"] });
  const filesystem = routes.findIndex((route) => route.handle === "filesystem");
  assert.ok(filesystem > 0);
  for (const route of routes.slice(0, filesystem)) {
    assert.equal(route.continue, true);
    assert.equal(route.status, undefined);
    assert.equal(route.dest, undefined);
  }
});

test("buildOutputConfig accepts every header entry in the real vercel.json and produces a valid regex for each", async () => {
  const vercelJsonPath = fileURLToPath(new URL("../vercel.json", import.meta.url));
  const vercelJson = JSON.parse(await readFile(vercelJsonPath, "utf8"));
  const { routes } = buildOutputConfig({
    headers: vercelJson.headers,
    staticFiles: ["index.html"],
  });
  const headerRoutes = routes.filter((route) => route.continue === true);
  assert.equal(headerRoutes.length, vercelJson.headers.length);
  for (const route of headerRoutes) {
    assert.doesNotThrow(() => new RegExp(route.src));
  }
});

test("buildOutputConfig throws on a path-to-regexp source it cannot translate", () => {
  assert.throws(
    () => buildOutputConfig({ headers: [{ source: "/:path*", headers: [] }], staticFiles: [] }),
    /:path\*/,
  );
});

test("buildOutputConfig throws on a headers entry with a has condition", () => {
  assert.throws(
    () =>
      buildOutputConfig({
        headers: [{ source: "/(.*)", headers: [], has: [{ type: "header", key: "x-test" }] }],
        staticFiles: [],
      }),
    /has/,
  );
});

test("the trailing-slash redirect regex matches an extensionless path and rejects a real static miss", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  const redirect = routes.find((route) => route.status === 308);
  const pattern = new RegExp(redirect.src);
  assert.deepEqual("/a/b".match(pattern)?.slice(1), ["a/b"]);
  assert.deepEqual("/admin".match(pattern)?.slice(1), ["admin"]);
  assert.equal(pattern.test("/api/search/"), false);
  assert.equal(pattern.test("/_next/static/x.js"), false);
  assert.equal(pattern.test("/missing/index.html"), false);
  assert.equal(pattern.test("/"), false);
});

test("the directory-index rewrite regex matches a trailing-slash path and rejects one with no slash", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  const rewrite = routes.find((route) => route.dest === "/$1/index.html");
  const pattern = new RegExp(rewrite.src);
  assert.deepEqual("/a/b/".match(pattern)?.slice(1), ["a/b"]);
  assert.equal(pattern.test("/a/b"), false);
});

test("buildOutputConfig omits the 404 fallback when the export has no 404.html", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  assert.equal(
    routes.some((route) => route.handle === "error"),
    false,
  );
});

test("staticOverrides gives the extensionless search index a JSON content type", () => {
  assert.deepEqual(staticOverrides(["index.html", "api/search", "images/a.png"]), {
    "api/search": { contentType: "application/json" },
  });
});

test("staticOverrides leaves an export without a search index alone", () => {
  assert.deepEqual(staticOverrides(["index.html"]), {});
});
