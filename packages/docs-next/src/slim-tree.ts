import * as PageTree from "fumadocs-core/page-tree";

// The client sidebar never reads `$ref`, a child's `$id`, or a page's
// `description`, and every `undefined` field still costs a `"$undefined"` in
// the flight data, which carries the whole tree on every page.
const DROPPED = new Set(["$ref", "$id", "description"]);

function slimNode<T extends object>(node: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined || DROPPED.has(key)) continue;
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

/**
 * The previous and next pages for the page footer, resolved on the server
 * from the full tree, since the slim tree the client gets has no descriptions.
 */
export function pageNeighbours(
  tree: PageTree.Root,
  url: string,
): { previous?: Neighbour; next?: Neighbour } {
  const { previous, next } = PageTree.findNeighbour(tree, url);
  const out: { previous?: Neighbour; next?: Neighbour } = {};
  const p = neighbour(previous);
  const n = neighbour(next);
  if (p) out.previous = p;
  if (n) out.next = n;
  return out;
}
