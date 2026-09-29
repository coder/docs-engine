import assert from "node:assert/strict";
import test from "node:test";
import { type Folder, type Item, flattenTree } from "fumadocs-core/page-tree";
import { type MetaData, type PageData, type VirtualFile, loader } from "fumadocs-core/source";
import { renderToFragment } from "../test/dom.js";
import { navTitlePlugin } from "./nav-title-plugin.js";

type WithNavTitle<T> = T & { nav_title?: unknown };
type Files = VirtualFile<{ pageData: WithNavTitle<PageData>; metaData: MetaData }>[];

function source(files: Files) {
  return loader({ baseUrl: "/", source: { files }, plugins: [navTitlePlugin()] });
}

function sidebarItem(docs: ReturnType<typeof source>, slugs: string[]): Item {
  const page = docs.getPage(slugs);
  assert.ok(page, `the source has /${slugs.join("/")}`);
  const item = flattenTree(docs.pageTree.children).find((node) => node.url === page.url);
  assert.ok(item, `the page tree lists ${page.url}`);
  return item;
}

// flattenTree only lists pages; a folder several levels deep has to be found
// by walking the tree itself.
function findFolder(nodes: (Folder | Item)[]): Folder | undefined {
  for (const node of nodes) {
    if (node.type === "folder") {
      if (node.children.length === 0) return node;
      const nested = findFolder(node.children as (Folder | Item)[]);
      if (nested) return nested;
    }
  }
  return undefined;
}

test("a code title renders as <code> in the sidebar", () => {
  const docs = source([
    {
      type: "page",
      path: "reference/cli/oauth2-provider/dcr/disable.md",
      data: { title: "`coder oauth2-provider dcr disable`" },
    },
  ]);
  const name = renderToFragment(
    sidebarItem(docs, ["reference", "cli", "oauth2-provider", "dcr", "disable"]).name,
  );
  assert.equal(name.querySelector("code")?.textContent, "coder oauth2-provider dcr disable");
});

test("nav_title overrides a code title's sidebar label, leaving the page's own title untouched", () => {
  const docs = source([
    {
      type: "page",
      path: "reference/cli/oauth2-provider/dcr/disable.md",
      data: {
        title: "`coder oauth2-provider dcr disable`",
        nav_title: "`disable`",
      },
    },
  ]);
  const page = docs.getPage(["reference", "cli", "oauth2-provider", "dcr", "disable"]);
  assert.ok(page);
  assert.equal(page.data.title, "`coder oauth2-provider dcr disable`");
  const name = renderToFragment(
    sidebarItem(docs, ["reference", "cli", "oauth2-provider", "dcr", "disable"]).name,
  );
  assert.equal(name.querySelector("code")?.textContent, "disable");
});

test("a plain title, with no nav_title, keeps its default string name untouched", () => {
  const docs = source([{ type: "page", path: "admin/users.md", data: { title: "Users" } }]);
  assert.equal(sidebarItem(docs, ["admin", "users"]).name, "Users");
});

test("a folder's meta title renders as <code> when it is a code title", () => {
  const docs = source([
    { type: "meta", path: "reference/cli/oauth2-provider/dcr/meta.json", data: { title: "`dcr`" } },
    {
      type: "page",
      path: "reference/cli/oauth2-provider/dcr/index.md",
      data: { title: "`coder oauth2-provider dcr`", nav_title: "`dcr`" },
    },
  ]);
  const folder = findFolder(docs.pageTree.children as (Folder | Item)[]);
  assert.ok(folder, "the tree has the dcr folder");
  const name = renderToFragment(folder.name);
  assert.equal(name.querySelector("code")?.textContent, "dcr");
});

test("a folder with a plain manifest title keeps its default string name untouched", () => {
  const docs = source([
    { type: "meta", path: "guides/meta.json", data: { title: "Guides" } },
    { type: "page", path: "guides/intro.md", data: { title: "Intro" } },
  ]);
  const folder = docs.pageTree.children.find((node): node is Folder => node.type === "folder");
  assert.ok(folder, "the tree has the guides folder");
  assert.equal(folder.name, "Guides");
});

test("the plugin is named so a loader's plugin list reads clearly", () => {
  assert.equal(navTitlePlugin().name, "coder:nav-title");
});
