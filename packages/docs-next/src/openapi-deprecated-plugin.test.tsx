import assert from "node:assert/strict";
import test from "node:test";
import { flattenTree } from "fumadocs-core/page-tree";
import { type LoaderPlugin, type PageData, type VirtualFile, loader } from "fumadocs-core/source";
import { openapiPlugin } from "fumadocs-openapi/server";
import { renderToFragment } from "../test/dom.js";
import { openapiDeprecatedPlugin } from "./openapi-deprecated-plugin.js";

type Files = VirtualFile<{ pageData: PageData & { _openapi?: unknown }; metaData: never }>[];

const files: Files = [
  {
    type: "page",
    path: "api/create-user-workspace-by-organization.md",
    data: {
      title: "Create user workspace by organization",
      _openapi: { method: "post", deprecated: true },
    },
  },
  {
    type: "page",
    path: "api/list-workspaces.md",
    data: { title: "List workspaces", _openapi: { method: "get" } },
  },
  { type: "page", path: "guide.md", data: { title: "Guide" } },
];

function sidebarName(plugins: LoaderPlugin[], url: string): DocumentFragment {
  const docs = loader({ baseUrl: "/", source: { files }, plugins });
  const item = flattenTree(docs.pageTree.children).find((node) => node.url === url);
  assert.ok(item, `the page tree lists ${url}`);
  return renderToFragment(item.name);
}

const DEPRECATED = "/api/create-user-workspace-by-organization";
const PILL = ".docs-deprecated-pill";

for (const [order, plugins] of [
  ["after the library's plugin", [openapiPlugin(), openapiDeprecatedPlugin()]],
  ["before the library's plugin", [openapiDeprecatedPlugin(), openapiPlugin()]],
] as const) {
  test(`a deprecated operation's sidebar item carries a visible Deprecated label, registered ${order}`, () => {
    const name = sidebarName([...plugins], DEPRECATED);
    assert.equal(name.querySelector(PILL)?.textContent?.trim(), "Deprecated endpoint");
    assert.equal(name.querySelector(`${PILL} .sr-only`)?.textContent?.trim(), "endpoint");
    assert.equal(
      name.querySelector(".line-through")?.textContent,
      "Create user workspace by organization",
    );
    assert.equal(name.querySelector(".font-mono:not(.docs-deprecated-pill)")?.textContent, "POST");
  });
}

test("the label is not inside the struck-through title", () => {
  const name = sidebarName([openapiPlugin(), openapiDeprecatedPlugin()], DEPRECATED);
  assert.equal(name.querySelector(`.line-through ${PILL}`), null);
});

test("an operation that is not deprecated, and a page that is no operation, get no label", () => {
  const plugins = [openapiPlugin(), openapiDeprecatedPlugin()];
  assert.equal(sidebarName(plugins, "/api/list-workspaces").querySelector(PILL), null);
  assert.equal(sidebarName(plugins, "/guide").querySelector(PILL), null);
});
