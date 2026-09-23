import assert from "node:assert/strict";
import test from "node:test";
import type { Item, Node } from "fumadocs-core/page-tree";
import {
  type LoaderPlugin,
  type MetaData,
  type PageData,
  type PageTreeBuilderContext,
  type VirtualFile,
  loader,
} from "fumadocs-core/source";
import { renderToStaticMarkup } from "react-dom/server";
import { stateBadgesPlugin } from "./state-badges-plugin.js";

// Fumadocs' page and meta data declare no `state`; the plugin reads it off
// whatever the file's frontmatter holds, so a fixture can carry any value there.
type WithState<T> = T & { state?: unknown };
type Files = VirtualFile<{ pageData: WithState<PageData>; metaData: WithState<MetaData> }>[];

function pageTree(files: Files) {
  return loader({ baseUrl: "/", source: { files }, plugins: [stateBadgesPlugin()] }).pageTree;
}

function findItem(nodes: Node[], url: string): Item | undefined {
  for (const node of nodes) {
    if (node.type === "page" && node.url === url) return node;
    if (node.type === "folder") {
      const found = findItem(node.children, url);
      if (found) return found;
    }
  }
  return undefined;
}

// The name markup is parsed by the jsdom test/jsdom-setup.mjs installs and
// asserted on through DOM queries rather than pattern-matched as text.
function parse(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

test("a page with state gets the sidebar pills after its name", () => {
  const tree = pageTree([
    { type: "page", path: "admin/users.md", data: { title: "Users", state: ["premium", "beta"] } },
  ]);
  const item = findItem(tree.children, "/admin/users");
  assert.ok(item, "the tree lists admin/users");
  const name = parse(renderToStaticMarkup(item.name));
  assert.equal(name.firstChild?.nodeType, 3, "the name comes first, as text");
  assert.equal(name.firstChild?.textContent, "Users");
  assert.deepEqual(
    [...name.children].map((el) => ({
      tag: el.tagName,
      state: el.getAttribute("data-state"),
      variant: el.getAttribute("data-variant"),
      label: el.getAttribute("aria-label"),
    })),
    [
      { tag: "SPAN", state: "premium", variant: "sidebar", label: "Premium" },
      { tag: "SPAN", state: "beta", variant: "sidebar", label: "Beta" },
    ],
  );
  assert.equal(name.querySelector("a"), null, "no link inside the sidebar item's own anchor");
});

test("a page without state, with an empty list, or with a state that is not a list is untouched", () => {
  const tree = pageTree([
    { type: "page", path: "plain.md", data: { title: "Plain" } },
    { type: "page", path: "empty.md", data: { title: "Empty", state: [] } },
    { type: "page", path: "scalar.md", data: { title: "Scalar", state: "premium" } },
  ]);
  assert.equal(findItem(tree.children, "/plain")?.name, "Plain");
  assert.equal(findItem(tree.children, "/empty")?.name, "Empty");
  assert.equal(findItem(tree.children, "/scalar")?.name, "Scalar");
});

// The guards a loader never reaches through a page file (no path, a path the
// storage lacks, a meta file) are exercised on the transformer itself, run
// with the builder context a real loader hands its plugins.
function builderContext(files: Files): PageTreeBuilderContext {
  let captured: PageTreeBuilderContext | undefined;
  const capture: LoaderPlugin = {
    transformPageTree: {
      file(node) {
        captured ??= this;
        return node;
      },
    },
  };
  // The page tree is built on first read.
  void loader({ baseUrl: "/", source: { files }, plugins: [capture] }).pageTree;
  assert.ok(captured, "the loader ran the file transformer");
  return captured;
}

test("an item with no file path, a missing file, or a meta file is untouched", () => {
  const context = builderContext([
    { type: "page", path: "index.md", data: { title: "Home" } },
    { type: "meta", path: "meta.json", data: { title: "Root", state: ["premium"] } },
  ]);
  assert.equal(context.storage.read("meta.json")?.format, "meta");
  assert.equal(context.storage.read("gone.md"), undefined);
  const file = stateBadgesPlugin().transformPageTree?.file;
  assert.ok(file, "the plugin transforms page-tree files");
  const item = (): Item => ({ type: "page", name: "users", url: "/users" });
  for (const filePath of [undefined, "gone.md", "meta.json"]) {
    assert.equal(file.call(context, item(), filePath).name, "users", String(filePath));
  }
});

test("the plugin is named so a loader's plugin list reads clearly", () => {
  assert.equal(stateBadgesPlugin().name, "coder:state-badges");
});
