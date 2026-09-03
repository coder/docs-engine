import assert from "node:assert/strict";
import { test } from "node:test";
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
  // Before the filesystem phase: an extensionless path gets its trailing slash (the
  // export was built with trailingSlash: true, so every internal link carries one).
  assert.deepEqual(routes[filesystem - 1], {
    src: "^/((?:[^/]+/)*[^/.]+)$",
    headers: { Location: "/$1/" },
    status: 308,
  });
  // After a filesystem miss: a directory URL resolves to its index.html.
  assert.deepEqual(routes.slice(filesystem + 1, error), [
    { src: "^/$", dest: "/index.html", check: true },
    { src: "^/(.+)/$", dest: "/$1/index.html", check: true },
  ]);
  // In the error phase: everything else is the exported 404 page.
  assert.deepEqual(routes.slice(error + 1), [{ src: "^.*$", dest: "/404.html", status: 404 }]);
});

test("buildOutputConfig omits the 404 fallback when the export has no 404.html", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  assert.equal(routes.some((route) => route.handle === "error"), false);
});

test("staticOverrides gives the extensionless search index a JSON content type", () => {
  assert.deepEqual(staticOverrides(["index.html", "api/search", "images/a.png"]), {
    "api/search": { contentType: "application/json" },
  });
});

test("staticOverrides leaves an export without a search index alone", () => {
  assert.deepEqual(staticOverrides(["index.html"]), {});
});
