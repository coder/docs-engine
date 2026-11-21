import * as PageTree from "fumadocs-core/page-tree";
import type { RoutedDocsProduct } from "@coder/docs-config/client";
import type { LoaderPlugin } from "fumadocs-core/source";

/**
 * A loader plugin that makes each product's folder a Fumadocs root folder
 * (`root: true`), so the sidebar scopes its tree, breadcrumbs and prev/next
 * footer to that product while a reader is inside it. The Coder tree is left
 * as the corpus built it: the Coder root `meta.json` names its pages, so a
 * product folder sits in the tree's `fallback`, and Coder's pages are the
 * tree itself. Page URLs and the corpus layout do not change.
 *
 * A corpus without the folder, such as every version but the latest, has no
 * root folder and so no product switcher. Register it beside
 * `stateBadgesPlugin` on every `loader()` the app builds.
 */
export function productRootsPlugin(products: readonly RoutedDocsProduct[]): LoaderPlugin {
  return {
    name: "coder:product-roots",
    transformPageTree: {
      folder(node, folderPath) {
        const product = products.find((candidate) => candidate.route === folderPath);
        if (!product) return node;
        node.root = true;
        node.name = product.label;
        node.description = product.description;
        return node;
      },
    },
  };
}

function topLevelFolders(tree: PageTree.Root): PageTree.Folder[] {
  const nodes = [...tree.children, ...(tree.fallback?.children ?? [])];
  return nodes.filter((node): node is PageTree.Folder => node.type === "folder");
}

/** The product root folders of a page tree, in the order the plugin's products list them. */
export function productRoots(tree: PageTree.Root): PageTree.Folder[] {
  return topLevelFolders(tree).filter((folder) => Boolean(folder.root));
}

/** The product root folder that holds the page at `url`, or undefined for a Coder page. */
export function rootProductOf(tree: PageTree.Root, url: string): PageTree.Folder | undefined {
  return productRoots(tree).find(
    (folder) =>
      folder.index?.url === url ||
      PageTree.findPath(folder.children, (node) => node.type === "page" && node.url === url) !==
        null,
  );
}

/** The URL a product's tab leads to: its index page, or else the first page inside it. */
export function productHome(folder: PageTree.Folder): string | undefined {
  if (folder.index) return folder.index.url;
  const page = PageTree.findPath(folder.children, (node) => node.type === "page")?.at(-1);
  return page?.type === "page" ? page.url : undefined;
}

/** The URL of the tree's own first page, the home a Coder tab leads to. */
export function treeHome(tree: PageTree.Root): string | undefined {
  const page = PageTree.findPath(tree.children, (node) => node.type === "page")?.at(-1);
  return page?.type === "page" ? page.url : undefined;
}
