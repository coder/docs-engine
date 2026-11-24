import assert from "node:assert/strict";
import test from "node:test";
import { flattenTree } from "fumadocs-core/page-tree";
import { type PageData, type VirtualFile, loader } from "fumadocs-core/source";
import { openapiPlugin } from "fumadocs-openapi/server";
import { renderToFragment } from "../../test/dom.js";
import { MethodBadge } from "./method-badge.js";

type Files = VirtualFile<{ pageData: PageData & { _openapi?: unknown }; metaData: never }>[];

/** The badge fumadocs-openapi's loader plugin puts on the sidebar item of a page with the sync's `_openapi` frontmatter. */
function sidebarBadge(method: string): Element | null {
  const files: Files = [
    { type: "page", path: "api/op.md", data: { title: "Op", _openapi: { method } } },
  ];
  const docs = loader({ baseUrl: "/", source: { files }, plugins: [openapiPlugin()] });
  const item = flattenTree(docs.pageTree.children).find((node) => node.url === "/api/op");
  return renderToFragment(item?.name).querySelector("span");
}

for (const method of ["get", "post", "put", "patch", "delete"]) {
  test(`the ${method.toUpperCase()} badge looks like the sidebar's, so the theme's contrast overrides cover both`, () => {
    const sidebar = sidebarBadge(method);
    const badge = renderToFragment(<MethodBadge method={method} />).querySelector("span");
    assert.equal(sidebar?.textContent, method.toUpperCase());
    assert.equal(badge?.textContent, method.toUpperCase());
    const colors = (el: Element | null | undefined) =>
      [...(el?.classList ?? [])].filter((name) => /^(dark:)?text-[a-z]+-\d+$/.test(name)).sort();
    assert.deepEqual(colors(badge), colors(sidebar));
    assert.ok(colors(badge).length === 2);
  });
}
