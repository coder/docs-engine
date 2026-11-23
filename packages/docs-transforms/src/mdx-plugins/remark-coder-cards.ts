// Convert `<div class="cards">` blocks into Fumadocs `Cards`/`Card` components.
// The block is a single unordered list whose items each start with a link: the
// link text is the card title, its URL the card href, and the text after a
// colon the optional description. Anything else leaves the block untouched.

import { splitAtClosingDiv } from "./html-delimiters.js";
import { flattenText, isHtml, type MdastNode } from "./mdast.js";

// Leading and trailing whitespace is tolerated, so the match also accepts CRLF.
const CARDS_OPEN = /^\s*<div\s+class="cards"\s*>\s*$/i;

// Base for resolving relative hrefs. Only its origin matters: a relative href
// that resolves to another origin is protocol-relative or backslash-relative.
const RESOLVE_BASE = "https://docs.invalid/";

// The href check runs here, not in the HTML sanitizer: an MDX attribute bypasses
// `rehype-sanitize-coder-docs.ts`.
function isSafeHref(href: string): boolean {
  try {
    const absolute = new URL(href);
    return absolute.protocol === "http:" || absolute.protocol === "https:";
  } catch {
    // Not absolute: a relative href must stay on the docs origin.
    try {
      return new URL(href, RESOLVE_BASE).origin === new URL(RESOLVE_BASE).origin;
    } catch {
      return false;
    }
  }
}

function containsHtml(nodes: MdastNode[]): boolean {
  return nodes.some((node) => node.type === "html" || containsHtml(node.children ?? []));
}

// Replace links with their text, so a description never nests a link in a card link.
function unwrapLinks(nodes: MdastNode[]): MdastNode[] {
  return nodes.flatMap((node) => {
    if (node.type === "link" || node.type === "linkReference") {
      return unwrapLinks(node.children ?? []);
    }
    if (node.children) node.children = unwrapLinks(node.children);
    return [node];
  });
}

// The description is the inline content after the link, minus its leading colon.
// Null means the item is malformed; an empty array means no description.
function descriptionOf(nodes: MdastNode[]): MdastNode[] | null {
  if (nodes.length === 0) return [];
  const [first, ...rest] = nodes;
  if (first?.type !== "text" || typeof first.value !== "string") return null;
  const stripped = first.value.replace(/^\s*:\s*/, "");
  if (stripped === first.value) return null;
  const tail = stripped ? [{ ...first, value: stripped }, ...rest] : rest;
  if (containsHtml(tail)) return null;
  return unwrapLinks(tail);
}

function attribute(name: string, value: string): MdastNode {
  return { type: "mdxJsxAttribute", name, value };
}

type Card = { title: string; href: string; description: MdastNode[] };

// One list item as a card, or null when it is not `[title](href)` with an optional description.
function cardOf(item: MdastNode): Card | null {
  if (item.type !== "listItem" || typeof item.checked === "boolean") return null;
  const paragraphs = item.children ?? [];
  if (paragraphs.length !== 1 || paragraphs[0]?.type !== "paragraph") return null;
  const [linkNode, ...tail] = paragraphs[0].children ?? [];
  if (linkNode?.type !== "link" || typeof linkNode.url !== "string") return null;
  const linkChildren = linkNode.children ?? [];
  if (containsHtml(linkChildren)) return null;

  const title = flattenText(linkNode).trim();
  if (!title || !isSafeHref(linkNode.url)) return null;

  const description = descriptionOf(tail);
  if (description === null) return null;
  return { title, href: linkNode.url, description };
}

function cardNode({ title, href, description }: Card): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name: "Card",
    attributes: [attribute("title", title), attribute("href", href)],
    children: description.length > 0 ? [{ type: "paragraph", children: description }] : [],
  };
}

type BuiltCards = { node: MdastNode; endIndex: number; after: string };

// Build the `Cards` node for a cards block whose opener is at `openIndex`, or null
// when the three siblings are not an opener, one unordered list, and a closer.
function buildCards(nodes: MdastNode[], openIndex: number): BuiltCards | null {
  const opener = nodes[openIndex];
  if (!isHtml(opener) || !CARDS_OPEN.test(opener.value)) return null;

  const list = nodes[openIndex + 1];
  if (list?.type !== "list" || list.ordered !== false) return null;

  const closer = nodes[openIndex + 2];
  if (!isHtml(closer)) return null;
  const split = splitAtClosingDiv(closer.value, 1);
  if (!split.closed || split.before.trim() !== "") return null;

  const cards: Card[] = [];
  for (const item of list.children ?? []) {
    const card = cardOf(item);
    if (!card) return null;
    cards.push(card);
  }
  if (cards.length === 0) return null;

  return {
    node: {
      type: "mdxJsxFlowElement",
      name: "Cards",
      attributes: [],
      children: cards.map(cardNode),
    },
    endIndex: openIndex + 2,
    after: split.after,
  };
}

// Convert every cards block in a sibling list, recursing into child lists first.
function transformList(nodes: MdastNode[]): MdastNode[] {
  for (const node of nodes) {
    if (node.children) node.children = transformList(node.children);
  }

  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const built = buildCards(nodes, i);
    if (built) {
      out.push(built.node);
      // Residual after the closing div is re-injected as-is, not re-scanned.
      if (built.after.trim()) out.push({ type: "html", value: built.after });
      i = built.endIndex;
      continue;
    }
    out.push(nodes[i] as MdastNode);
  }
  return out;
}

export function remarkCoderCards() {
  return (tree: MdastNode): void => {
    if (tree.children) tree.children = transformList(tree.children);
  };
}
