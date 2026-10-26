import assert from "node:assert/strict";
import { test } from "node:test";
import {
  anchorResolves,
  applyApprovals,
  classicAnchorIds,
  classicRoute,
  compareAnchors,
  compileRule,
  destinationSamples,
  followRedirects,
  groupByKind,
  INFO_KINDS,
  manifestPages,
  pageIds,
  parseClassicDocsPath,
  sitePagePath,
  versionFormPaths,
} from "./url-parity-helpers.mjs";

test("classicRoute drops ./, index files, and the .md extension", () => {
  assert.equal(classicRoute("./README.md"), "");
  assert.equal(classicRoute("./admin/index.md"), "admin");
  assert.equal(classicRoute("./admin/users.md"), "admin/users");
  assert.equal(classicRoute("./workspaces/README.md"), "workspaces");
  assert.equal(classicRoute("./reference/cli/some_command.md"), "reference/cli/some_command");
});

test("manifestPages lists every node with a path once, plus the classic /about alias", () => {
  const pages = manifestPages({
    routes: [
      { title: "About", path: "./README.md" },
      {
        title: "Admin",
        path: "./admin/index.md",
        children: [
          { title: "Group" },
          { title: "Users", path: "./admin/users.md" },
          { title: "Again", path: "./admin/users.md" },
        ],
      },
    ],
  });
  assert.deepEqual(pages, [
    { route: "", file: "README.md" },
    { route: "about", file: "README.md" },
    { route: "admin", file: "admin/index.md" },
    { route: "admin/users", file: "admin/users.md" },
  ]);
});

test("classicAnchorIds slugs headings the way the classic renderer does", async () => {
  const ids = await classicAnchorIds(
    [
      "---",
      "title: Front matter is not content",
      "---",
      "",
      "# Page title",
      "",
      "## Install `coder` (Linux)",
      "",
      "## Install `coder` (Linux)",
      "",
      '<div class="tabs">',
      "",
      "## UI",
      "",
      "</div>",
      "",
      '<h3 id="custom">Raw heading</h3>',
      "",
      '<a id="legacy-anchor"></a>',
      "",
      "### Premium feature (Premium)",
    ].join("\n"),
  );
  assert.deepEqual(ids, [
    "install-coder-linux",
    "install-coder-linux-1",
    "ui",
    "custom",
    "legacy-anchor",
    "premium-feature-premium",
  ]);
});

test("pageIds collects every element id on a page", () => {
  const html =
    '<h1 class="x">T</h1><h2 id="roles" class="a">Roles</h2><div id=\'tab-cli\'></div><a id="x&amp;y"></a>';
  assert.deepEqual([...pageIds(html)].toSorted(), ["roles", "tab-cli", "x&y"]);
});

test("pageIds reads ids from elements only, not from comments, scripts or attribute text", () => {
  const html = [
    '<h2 id="real">Real</h2>',
    '<!-- <a id="commented"></a> -->',
    "<script>el.innerHTML = '<b id=\"scripted\"></b>';</script>",
    "<p title=' id=\"quoted\"'>Text</p>",
    '<a id="slash&#x2F;ok"></a>',
  ].join("");
  assert.deepEqual([...pageIds(html)].toSorted(), ["real", "slash/ok"]);
});

test("compareAnchors reports classic anchors the site lacks, with a likely cause", () => {
  const missing = compareAnchors(
    ["roles", "built-in-roles", "step-1-install", "2-configure", "ui", "cli-1", "gone"],
    new Set([
      "roles",
      "builtin-roles",
      "install",
      "configure",
      "radix-_R_1_-content-ui",
      "radix-_R_2_-content-cli",
      "toc-title",
    ]),
  );
  assert.deepEqual(missing, [
    {
      anchor: "built-in-roles",
      kind: "anchor-changed",
      renamedTo: "builtin-roles",
      reason: "punctuation",
    },
    {
      anchor: "step-1-install",
      kind: "anchor-changed",
      renamedTo: "install",
      reason: "step-prefix",
    },
    {
      anchor: "2-configure",
      kind: "anchor-changed",
      renamedTo: "configure",
      reason: "step-prefix",
    },
    { anchor: "ui", kind: "anchor-missing", reason: "tab-label" },
    { anchor: "cli-1", kind: "anchor-missing", reason: "tab-label" },
    { anchor: "gone", kind: "anchor-missing" },
  ]);
});

test("compareAnchors counts a raw-HTML anchor the sanitizer prefixed as resolving, not a tab label", () => {
  const html = [
    '<h2 id="roles">Roles</h2>',
    '<a id="user-content-legacy-anchor"></a>',
    '<a id="user-content-ui"></a>',
    '<div role="tabpanel" id="radix-_R_1_-content-cli"></div>',
  ].join("");
  const missing = compareAnchors(
    ["roles", "legacy-anchor", "ui", "cli", "user", "gone"],
    pageIds(html),
  );
  assert.deepEqual(missing, [
    { anchor: "cli", kind: "anchor-missing", reason: "tab-label" },
    { anchor: "user", kind: "anchor-missing" },
    { anchor: "gone", kind: "anchor-missing" },
  ]);
});

test("anchorResolves accepts a page's own id or a raw anchor's prefixed id", () => {
  const ids = pageIds('<h2 id="roles">Roles</h2><a id="user-content-configuring-sso"></a>');
  assert.equal(anchorResolves("roles", ids), true);
  assert.equal(anchorResolves("configuring-sso", ids), true);
  assert.equal(anchorResolves("user-content-roles", ids), false);
  assert.equal(anchorResolves("gone", ids), false);
});

test("compileRule matches Next.js redirect sources and fills the destination", () => {
  const literal = compileRule({ source: "/docs/old", destination: "/docs/new" });
  assert.equal(literal.apply("/docs/old"), "/docs/new");
  assert.equal(literal.apply("/docs/old/child"), null);

  const regex = compileRule({ source: "/docs/v2/:slug(.*)", destination: "/docs/:slug" });
  assert.equal(regex.apply("/docs/v2/admin/users"), "/docs/admin/users");

  const star = compileRule({
    source: "/docs/ai-coder/ai-bridge/:path*",
    destination: "/docs/ai-coder/ai-gateway/:path*",
  });
  assert.equal(star.apply("/docs/ai-coder/ai-bridge"), "/docs/ai-coder/ai-gateway");
  assert.equal(star.apply("/docs/ai-coder/ai-bridge/setup"), "/docs/ai-coder/ai-gateway/setup");
  assert.equal(star.apply("/docs/ai-coder/ai-bridgework"), null);

  const glued = compileRule({
    source: "/docs/code-server/v3:slug(.*)",
    destination: "/docs/code-server/@v3:slug",
  });
  assert.equal(glued.apply("/docs/code-server/v3/install"), "/docs/code-server/@v3/install");

  const version = compileRule({
    source: "/docs/@:version(v2\\.3[4-9]\\..+)/ai-coder/ai-bridge",
    destination: "/docs/@:version/ai-coder/ai-gateway",
  });
  assert.equal(
    version.apply("/docs/@v2.36.6/ai-coder/ai-bridge"),
    "/docs/@v2.36.6/ai-coder/ai-gateway",
  );
  assert.equal(version.apply("/docs/@v2.29.1/ai-coder/ai-bridge"), null);
  assert.equal(version.pattern, true);
  assert.equal(literal.pattern, false);
});

test("followRedirects chains rules and stops on a loop", () => {
  const rules = [
    { source: "/docs/a", destination: "/docs/b" },
    { source: "/docs/b", destination: "/docs/c" },
    { source: "/docs/x", destination: "/docs/y" },
    { source: "/docs/y", destination: "/docs/x" },
  ].map(compileRule);
  assert.deepEqual(followRedirects("/docs/a", rules), { target: "/docs/c", hops: 2 });
  assert.deepEqual(followRedirects("/docs/c", rules), { target: "/docs/c", hops: 0 });
  assert.equal(followRedirects("/docs/x", rules).loop, true);
});

test("destinationSamples tries version tags, a real page, and literal alternatives", () => {
  const sample = {
    tags: ["v2.36.6", "v2.29.19"],
    pages: ["", "admin", "admin/users", "about/contributing/modules"],
  };
  const version = compileRule({
    source: "/docs/@:version(v2\\.3[4-9]\\..+)/ai-coder/ai-bridge/:path*",
    destination: "/docs/@:version/ai-coder/ai-gateway/:path*",
  });
  assert.deepEqual(destinationSamples(version, sample), [
    { from: "/docs/@v2.36.6/ai-coder/ai-bridge", to: "/docs/@v2.36.6/ai-coder/ai-gateway" },
  ]);
  const literal = compileRule({ source: "/docs/old", destination: "/docs/new" });
  assert.deepEqual(destinationSamples(literal, sample), [{ from: "/docs/old", to: "/docs/new" }]);
  const rest = compileRule({ source: "/docs/coder-oss/:slug(.*)", destination: "/docs/:slug" });
  assert.deepEqual(destinationSamples(rest, sample), [
    { from: "/docs/coder-oss/admin/users", to: "/docs/admin/users" },
  ]);
  const choice = compileRule({
    source: "/docs/v2/:version(latest|main)/:slug*",
    destination: "/docs/:slug*",
  });
  assert.deepEqual(destinationSamples(choice, sample), [{ from: "/docs/v2/latest", to: "/docs" }]);
  const moved = compileRule({
    source: "/docs/contributing/:slug(.*)",
    destination: "/docs/about/contributing/:slug",
  });
  assert.deepEqual(destinationSamples(moved, sample), [
    { from: "/docs/contributing/modules", to: "/docs/about/contributing/modules" },
  ]);
  const unsampled = compileRule({ source: "/docs/:page", destination: "/docs/x/:page" });
  assert.deepEqual(destinationSamples(unsampled, sample), []);
});

test("parseClassicDocsPath reads the version segment the classic site accepts", () => {
  assert.deepEqual(parseClassicDocsPath("/docs"), { line: null, slug: "" });
  assert.deepEqual(parseClassicDocsPath("/docs/admin/users/"), { line: null, slug: "admin/users" });
  assert.deepEqual(parseClassicDocsPath("/docs/v2.36/admin"), { line: "2.36", slug: "admin" });
  assert.deepEqual(parseClassicDocsPath("/docs/@v2.36/admin"), { line: "2.36", slug: "admin" });
  assert.deepEqual(parseClassicDocsPath("/docs/@v2.36.4/admin"), { line: "2.36", slug: "admin" });
  assert.deepEqual(parseClassicDocsPath("/docs/@release%2F2.36/admin"), {
    line: "2.36",
    slug: "admin",
  });
  assert.deepEqual(parseClassicDocsPath("/docs/@main/admin"), { line: "main", slug: "admin" });
  assert.deepEqual(parseClassicDocsPath("/docs/admin#roles"), {
    line: null,
    slug: "admin",
    anchor: "roles",
  });
  assert.deepEqual(parseClassicDocsPath("/docs/code-server/install"), { outside: "code-server" });
  assert.deepEqual(parseClassicDocsPath("/docs/v1/admin"), { outside: "v1" });
  assert.deepEqual(parseClassicDocsPath("/docs/@some-branch/admin"), {
    outside: "ref some-branch",
  });
  assert.equal(parseClassicDocsPath("/pricing"), null);
});

test("sitePagePath serves the mainline at the root and every other version under its segment", () => {
  assert.equal(sitePagePath("2.37", "2.37", ""), "/");
  assert.equal(sitePagePath("2.37", "2.37", "admin/users"), "/admin/users");
  assert.equal(sitePagePath("2.36", "2.37", ""), "/v2.36");
  assert.equal(sitePagePath("2.36", "2.37", "admin/users"), "/v2.36/admin/users");
  assert.equal(sitePagePath("main", "2.37", "admin"), "/@main/admin");
});

test("versionFormPaths lists every version prefix the classic site accepts for a line", () => {
  assert.deepEqual(versionFormPaths({ id: "2.36", tag: "2.36.6" }, "admin"), [
    { path: "/v2.36/admin", kind: "version-url-form" },
    { path: "/@v2.36/admin", kind: "version-url-form-classic" },
    { path: "/@v2.36.6/admin", kind: "version-url-form" },
    { path: "/@release%2F2.36/admin", kind: "version-url-form-classic" },
    { path: "/@release/2.36/admin", kind: "version-url-form-classic" },
  ]);
  assert.deepEqual(
    versionFormPaths({ id: "2.36" }, "").map((form) => form.path),
    ["/v2.36", "/@v2.36", "/@release%2F2.36", "/@release/2.36"],
  );
});

test("applyApprovals separates approved deltas and reports stale approvals", () => {
  const mismatches = [
    { kind: "anchor-missing", url: "/docs/admin", anchor: "ui" },
    { kind: "missing-page", url: "/docs/gone" },
  ];
  const approved = [
    { kind: "anchor-missing", url: "/docs/admin", anchor: "ui", reason: "tabs" },
    { kind: "missing-page", url: "/docs/fixed", reason: "renamed" },
  ];
  const result = applyApprovals(mismatches, approved);
  assert.deepEqual(result.failing, [{ kind: "missing-page", url: "/docs/gone" }]);
  assert.equal(result.approved.length, 1);
  assert.deepEqual(result.stale, [approved[1]]);
});

test("groupByKind counts mismatches per kind, largest first", () => {
  const groups = groupByKind([
    { kind: "a", url: "1" },
    { kind: "b", url: "2" },
    { kind: "b", url: "3" },
  ]);
  assert.deepEqual(
    groups.map(([kind, items]) => [kind, items.length]),
    [
      ["b", 2],
      ["a", 1],
    ],
  );
});

test("only redirect-unchecked is informational; every version form fails the check", () => {
  assert.deepEqual([...INFO_KINDS], ["redirect-unchecked"]);
  for (const kind of ["version-url-form", "version-url-form-classic"]) {
    assert.equal(INFO_KINDS.has(kind), false, kind);
  }
});
