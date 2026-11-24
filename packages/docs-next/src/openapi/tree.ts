import type * as PageTree from "fumadocs-core/page-tree";

// The same tree object for every render, so the flight payload dedupes it like the uncollapsed one.
const collapsed = new WeakMap<PageTree.Root, Map<string, PageTree.Root>>();

/**
 * The page tree with each folder under `urlPrefix` reduced to its index page,
 * so pages outside the API reference don't carry hundreds of operation links
 * in their sidebar payload. Folders without an index page are left as they are.
 */
export function collapseFoldersUnder(tree: PageTree.Root, urlPrefix: string): PageTree.Root {
  let byPrefix = collapsed.get(tree);
  if (!byPrefix) collapsed.set(tree, (byPrefix = new Map()));
  const cached = byPrefix.get(urlPrefix);
  if (cached) return cached;
  const visit = (nodes: PageTree.Node[]): PageTree.Node[] =>
    nodes.map((node) => {
      if (node.type !== "folder") return node;
      if (node.index && node.index.url.startsWith(urlPrefix)) return node.index;
      return { ...node, children: visit(node.children) };
    });
  const result = { ...tree, children: visit(tree.children) };
  byPrefix.set(urlPrefix, result);
  return result;
}
