import assert from "node:assert/strict";
import test from "node:test";
import { type Folder, type Item, flattenTree } from "fumadocs-core/page-tree";
import { type MetaData, type PageData, type VirtualFile, loader } from "fumadocs-core/source";
import { renderToFragment } from "../test/dom.js";
import { stateBadgesPlugin } from "./state-badges-plugin.js";

// Fumadocs' page and meta data declare no `state`; the plugin reads it off
// whatever the file's frontmatter holds, so a fixture can carry any value there.
type WithState<T> = T & { state?: unknown };
type Files = VirtualFile<{ pageData: WithState<PageData>; metaData: WithState<MetaData> }>[];

function source(files: Files) {
  return loader({ baseUrl: "/", source: { files }, plugins: [stateBadgesPlugin()] });
}

// The sidebar item the source lists for a page, looked up through the source's
// own API rather than by walking the tree by hand.
function sidebarItem(docs: ReturnType<typeof source>, slugs: string[]): Item {
  const page = docs.getPage(slugs);
  assert.ok(page, `the source has /${slugs.join("/")}`);
  const item = flattenTree(docs.pageTree.children).find((node) => node.url === page.url);
  assert.ok(item, `the page tree lists ${page.url}`);
  return item;
}

test("a page with state gets the sidebar pills after its name", () => {
  const docs = source([
    { type: "page", path: "admin/users.md", data: { title: "Users", state: ["premium", "beta"] } },
  ]);
  const name = renderToFragment(sidebarItem(docs, ["admin", "users"]).name);
  assert.equal(name.firstChild?.nodeType, 3, "the name comes first, as text");
  assert.equal(name.firstChild?.textContent, "Users");
  assert.equal(name.children.length, 1, "the pills come as one wrapper after the name");
  assert.equal(name.firstElementChild?.className, "docs-state-pills-sidebar");
  assert.deepEqual(
    [...name.querySelectorAll(".docs-state-pill")].map((el) => ({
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
  const docs = source([
    { type: "page", path: "plain.md", data: { title: "Plain" } },
    { type: "page", path: "empty.md", data: { title: "Empty", state: [] } },
    { type: "page", path: "scalar.md", data: { title: "Scalar", state: "premium" } },
  ]);
  assert.equal(sidebarItem(docs, ["plain"]).name, "Plain");
  assert.equal(sidebarItem(docs, ["empty"]).name, "Empty");
  assert.equal(sidebarItem(docs, ["scalar"]).name, "Scalar");
});

test("a folder's meta file carrying state gets no pills; only pages do", () => {
  const docs = source([
    { type: "meta", path: "guides/meta.json", data: { title: "Guides", state: ["premium"] } },
    { type: "page", path: "guides/intro.md", data: { title: "Intro" } },
  ]);
  const folder = docs.pageTree.children.find((node): node is Folder => node.type === "folder");
  assert.ok(folder, "the tree has the guides folder");
  assert.equal(folder.name, "Guides");
  assert.equal(sidebarItem(docs, ["guides", "intro"]).name, "Intro");
});

// The sync writes each section's meta.json with its title, so the folder's name
// comes from there rather than from the index page's sidebar item.
test("a folder whose index page has state gets that page's pills after its name", () => {
  const docs = source([
    {
      type: "meta",
      path: "agent-relay/meta.json",
      data: { title: "Agent Relay", pages: ["setup"] },
    },
    {
      type: "page",
      path: "agent-relay/index.md",
      data: { title: "Agent Relay", state: ["premium", "beta"] },
    },
    { type: "page", path: "agent-relay/setup.md", data: { title: "Setup" } },
  ]);
  const folder = docs.pageTree.children.find((node): node is Folder => node.type === "folder");
  assert.ok(folder?.index, "the tree has the agent-relay folder with its index page");
  const name = renderToFragment(folder.name);
  assert.equal(name.firstChild?.textContent, "Agent Relay");
  assert.equal(name.querySelectorAll(".docs-state-pills-sidebar").length, 1, "one set of pills");
  assert.deepEqual(
    [...name.querySelectorAll(".docs-state-pill")].map((el) => el.getAttribute("data-state")),
    ["premium", "beta"],
  );
  assert.equal(sidebarItem(docs, ["agent-relay", "setup"]).name, "Setup");
});

test("a folder named after its index page shows that page's pills once", () => {
  const docs = source([
    {
      type: "page",
      path: "agent-relay/index.md",
      data: { title: "Agent Relay", state: ["premium"] },
    },
    { type: "page", path: "agent-relay/setup.md", data: { title: "Setup" } },
  ]);
  const folder = docs.pageTree.children.find((node): node is Folder => node.type === "folder");
  assert.ok(folder?.index, "the tree has the agent-relay folder with its index page");
  const name = renderToFragment(folder.name);
  assert.equal(name.querySelectorAll(".docs-state-pill").length, 1);
});

test("a folder whose index page has no state keeps a plain name", () => {
  const docs = source([
    { type: "meta", path: "guides/meta.json", data: { title: "Guides", pages: ["intro"] } },
    { type: "page", path: "guides/index.md", data: { title: "Guides" } },
    { type: "page", path: "guides/intro.md", data: { title: "Intro" } },
  ]);
  const folder = docs.pageTree.children.find((node): node is Folder => node.type === "folder");
  assert.ok(folder?.index, "the tree has the guides folder with its index page");
  assert.equal(folder.name, "Guides");
});

test("the plugin is named so a loader's plugin list reads clearly", () => {
  assert.equal(stateBadgesPlugin().name, "coder:state-badges");
});
