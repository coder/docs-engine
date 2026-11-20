import assert from "node:assert/strict";
import test from "node:test";
import type { Folder } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { pageFile } from "../test/source.js";
import { productHome, productRoots, productRootsPlugin, rootProductOf } from "./product-roots.js";
import type { DocsSource } from "./types.js";

const codeServer = {
  route: "code-server",
  label: "code-server",
  description: "VS Code in the browser",
};

function corpus(withCodeServer: boolean): DocsSource {
  const files = [
    pageFile("index.md", { title: "Home" }),
    pageFile("admin/index.md", { title: "Administration" }),
    pageFile("admin/users.md", { title: "Users" }),
    { type: "meta" as const, path: "meta.json", data: { pages: ["index", "admin"] } },
    ...(withCodeServer
      ? [
          pageFile("code-server/index.md", { title: "code-server" }),
          pageFile("code-server/install.md", { title: "Install" }),
          {
            type: "meta" as const,
            path: "code-server/meta.json",
            data: { pages: ["index", "install"] },
          },
        ]
      : []),
  ];
  return loader({ baseUrl: "/", source: { files }, plugins: [productRootsPlugin([codeServer])] });
}

test("the code-server folder becomes a root folder with the product's title and description", () => {
  const roots = productRoots(corpus(true).pageTree);
  assert.equal(roots.length, 1);
  assert.equal(roots[0]?.name, "code-server");
  assert.equal(roots[0]?.description, "VS Code in the browser");
  assert.equal(roots[0]?.root, true);
  assert.equal(productHome(roots[0] as Folder), "/code-server");
});

test("a corpus with no code-server folder has no product roots", () => {
  assert.deepEqual(productRoots(corpus(false).pageTree), []);
});

test("the Coder tree is left as the corpus built it", () => {
  const tree = corpus(true).pageTree;
  assert.deepEqual(
    tree.children.map((node) => node.type === "folder" && Boolean(node.root)),
    [false, false],
    "no Coder node is a root folder",
  );
  assert.equal(tree.children.length, 2, "code-server is not among the Coder children");
});

test("rootProductOf finds the product a page belongs to, and none for a Coder page", () => {
  const tree = corpus(true).pageTree;
  assert.equal(rootProductOf(tree, "/code-server/install")?.name, "code-server");
  assert.equal(rootProductOf(tree, "/code-server")?.name, "code-server");
  assert.equal(rootProductOf(tree, "/admin/users"), undefined);
  assert.equal(rootProductOf(tree, "/nowhere"), undefined);
});

test("a folder that only shares a prefix with a product is not marked", () => {
  const files = [
    pageFile("index.md"),
    pageFile("code-server-notes/index.md"),
    { type: "meta" as const, path: "code-server-notes/meta.json", data: { pages: ["index"] } },
  ];
  const tree = loader({
    baseUrl: "/",
    source: { files },
    plugins: [productRootsPlugin([codeServer])],
  }).pageTree;
  assert.deepEqual(productRoots(tree), []);
});
