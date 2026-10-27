import { fromMarkdown } from "mdast-util-from-markdown";
import { type DefaultTreeAdapterMap, parseFragment } from "parse5";
import { isHtml, type MdastNode } from "./mdx-plugins/mdast.js";

type ParsedNode = DefaultTreeAdapterMap["childNode"];

function tabDivLines(nodes: ParsedNode[], found: number[]): void {
  for (const node of nodes) {
    if (!("tagName" in node)) continue;
    const classes = node.attrs.find((a) => a.name === "class")?.value.split(/\s+/) ?? [];
    if (node.tagName === "div" && classes.includes("tab")) {
      found.push(node.sourceCodeLocation?.startLine ?? 1);
    }
    tabDivLines(node.childNodes, found);
  }
}

/**
 * Every `<div>` whose class list holds `tab`, a common typo for the `tabs` opener that renders
 * its tab headings as real headings. Lines are 1-based in `content`; code is never visited.
 */
export function findTabClassTypos(content: string): { line: number }[] {
  const lines: number[] = [];
  const visit = (node: MdastNode): void => {
    if (isHtml(node)) {
      const start = node.position?.start?.line ?? 1;
      const found: number[] = [];
      tabDivLines(parseFragment(node.value, { sourceCodeLocationInfo: true }).childNodes, found);
      for (const line of found) lines.push(start + line - 1);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(fromMarkdown(content) as MdastNode);
  return lines.map((line) => ({ line }));
}
