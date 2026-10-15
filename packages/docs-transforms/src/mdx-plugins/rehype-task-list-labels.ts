// GFM task items render an unlabelled `<input type="checkbox">`; wrap it and the item's
// own inline text in a `<label>` so the checkbox has an accessible name.

import type { HastNode } from "./rehype-sanitize-coder-docs.js";

const BLOCK_TAGS = new Set([
  "ul",
  "ol",
  "p",
  "div",
  "pre",
  "blockquote",
  "table",
  "details",
  "figure",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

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
  while (end < children.length) {
    const child = children[end];
    if (child?.type === "element" && BLOCK_TAGS.has(child.tagName ?? "")) break;
    end++;
  }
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
