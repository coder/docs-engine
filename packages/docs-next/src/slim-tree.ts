import * as PageTree from "fumadocs-core/page-tree";

// The client sidebar never reads `$ref`, a child's `$id`, or a page's
// `description`, and every `undefined` field still costs a `"$undefined"` in
// the flight data, which carries the whole tree on every page. A root folder
// is the exception: `DocsLayout` builds its tabs from `$id` and `description`
// on folders where `root` is set, so those two fields must survive there.
const DROPPED = new Set(["$ref", "$id", "description"]);

function slimNode<T extends object>(node: T): T {
  const keepRootFields = "root" in node && Boolean((node as { root?: boolean | string }).root);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined) continue;
    if (DROPPED.has(key) && !(keepRootFields && (key === "$id" || key === "description"))) continue;
    if (key === "children" && Array.isArray(value))
      out[key] = value.map((child) => slimNode(child));
    else if ((key === "index" || key === "fallback") && value && typeof value === "object")
      out[key] = slimNode(value);
    else out[key] = value;
  }
  return out as T;
}

const slimmed = new WeakMap<PageTree.Root, PageTree.Root>();

/** The page tree as the sidebar needs it: names, urls, and structure only. */
export function slimPageTree(tree: PageTree.Root): PageTree.Root {
  let slim = slimmed.get(tree);
  if (!slim) {
    slim = tree.$id === undefined ? slimNode(tree) : { ...slimNode(tree), $id: tree.$id };
    slimmed.set(tree, slim);
  }
  return slim;
}

type Neighbour = Pick<PageTree.Item, "type" | "name" | "url" | "description">;

function neighbour(item: PageTree.Item | undefined): Neighbour | undefined {
  if (!item) return undefined;
  const out: Neighbour = { type: "page", name: item.name, url: item.url };
  if (item.description !== undefined) out.description = item.description;
  return out;
}

// Mirrors fumadocs-ui's client `useFooterItems`, which skips external pages
// (`node.type === "page" && !node.external`). `PageTree.findNeighbour` uses
// `flattenTree`, which keeps them, so a footer built from it could show an
// external link as a previous/next card.
function flattenFooterPages(nodes: PageTree.Node[]): PageTree.Item[] {
  const out: PageTree.Item[] = [];
  for (const node of nodes) {
    if (node.type === "folder") {
      if (node.index) out.push(node.index);
      out.push(...flattenFooterPages(node.children));
    } else if (node.type === "page" && !node.external) {
      out.push(node);
    }
  }
  return out;
}

/**
 * The previous and next pages for the page footer, resolved on the server
 * from the full tree, since the slim tree the client gets has no descriptions.
 */
export function pageNeighbours(
  tree: PageTree.Root,
  url: string,
): { previous?: Neighbour; next?: Neighbour } {
  const roots = PageTree.getPageTreeRoots(tree);
  if (tree.fallback) roots.push(tree.fallback);
  for (const root of roots) {
    const list = flattenFooterPages(root.children);
    const idx = list.findIndex((item) => item.url === url);
    if (idx === -1) continue;
    const out: { previous?: Neighbour; next?: Neighbour } = {};
    const p = neighbour(list[idx - 1]);
    const n = neighbour(list[idx + 1]);
    if (p) out.previous = p;
    if (n) out.next = n;
    return out;
  }
  return {};
}
