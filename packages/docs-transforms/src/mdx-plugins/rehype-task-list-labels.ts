// GFM task items render an unlabelled `<input type="checkbox">`; wrap it and the item's
// own inline text in a `<label>` so the checkbox has an accessible name.

import type { HastNode } from "./rehype-sanitize-coder-docs.js";

// HTML phrasing content, less the labelable and label elements a <label> must not contain.
const PHRASING_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "br",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "i",
  "img",
  "ins",
  "kbd",
  "mark",
  "picture",
  "q",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "svg",
  "time",
  "tt",
  "u",
  "var",
  "wbr",
]);

const isPhrasing = (node: HastNode | undefined): boolean =>
  node?.type === "text" ||
  node?.type === "comment" ||
  node?.type === "mdxJsxTextElement" ||
  (node?.type === "element" && PHRASING_TAGS.has(node.tagName ?? ""));

const isElement = (node: HastNode | undefined, tagName: string): boolean =>
  node?.type === "element" && node.tagName === tagName;

const isCheckbox = (node: HastNode | undefined): boolean =>
  isElement(node, "input") && node?.properties?.type === "checkbox";

const isTaskItem = (node: HastNode): boolean => {
  const className = node.properties?.className;
  return isElement(node, "li") && Array.isArray(className) && className.includes("task-list-item");
};

function firstElementIndex(children: HastNode[]): number {
  return children.findIndex((child) => child.type === "element");
}

function labelIn(parent: HastNode): boolean {
  const children = parent.children ?? [];
  const start = firstElementIndex(children);
  if (start === -1 || !isCheckbox(children[start])) return false;
  let end = start + 1;
  while (isPhrasing(children[end])) end++;
  const label: HastNode = {
    type: "element",
    tagName: "label",
    properties: {},
    children: children.slice(start, end),
  };
  parent.children = [...children.slice(0, start), label, ...children.slice(end)];
  return true;
}

function visit(node: HastNode): void {
  if (isTaskItem(node)) {
    const children = node.children ?? [];
    const first = children[firstElementIndex(children)];
    if (!labelIn(node) && first && isElement(first, "p")) labelIn(first);
  }
  for (const child of node.children ?? []) visit(child);
}

export function rehypeTaskListLabels() {
  return (tree: HastNode): void => visit(tree);
}
