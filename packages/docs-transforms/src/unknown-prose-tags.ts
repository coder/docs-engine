import { MDX_COMPONENT_NAMES } from "@coder/docs-config";
import { fromMarkdown } from "mdast-util-from-markdown";
import { type DefaultTreeAdapterMap, html, parseFragment } from "parse5";
import { isHtml, type MdastNode } from "./mdx-plugins/mdast.js";
import { coderSanitizeSchema } from "./mdx-plugins/rehype-sanitize-coder-docs.js";

type ParsedNode = DefaultTreeAdapterMap["childNode"];

const SANITIZER_KEEPS = new Set((coderSanitizeSchema.tagNames ?? []).map((t) => t.toLowerCase()));
const KNOWN_HTML = new Set<string>(Object.values(html.TAG_NAMES));
const MAPPED_COMPONENTS = new Set<string>(MDX_COMPONENT_NAMES);
const SOURCE_TAG_NAME = /^<([A-Za-z][A-Za-z0-9-]*)/;

function collect(
  nodes: ParsedNode[],
  source: string,
  firstLine: number,
  found: { line: number; tag: string }[],
): void {
  for (const node of nodes) {
    if (!("tagName" in node)) continue;
    const loc = node.sourceCodeLocation;
    const name = loc ? SOURCE_TAG_NAME.exec(source.slice(loc.startOffset))?.[1] : undefined;
    const tag = name ?? node.tagName;
    if (
      !SANITIZER_KEEPS.has(node.tagName) &&
      !KNOWN_HTML.has(node.tagName) &&
      !MAPPED_COMPONENTS.has(tag)
    ) {
      found.push({ line: firstLine + (loc?.startLine ?? 1) - 1, tag });
    }
    collect(node.childNodes, source, firstLine, found);
    if (node.tagName === "template" && "content" in node) {
      collect(node.content.childNodes, source, firstLine, found);
    }
  }
}

/**
 * Every tag outside code that the sanitizer drops and that is neither an HTML element parse5
 * knows nor a component the engine maps, such as `<port>` written in prose: the reader never
 * sees it. Lines are 1-based in `content`.
 */
export function findUnknownProseTags(content: string): { line: number; tag: string }[] {
  const found: { line: number; tag: string }[] = [];
  const visit = (node: MdastNode): void => {
    if (isHtml(node)) {
      const parsed = parseFragment(node.value, { sourceCodeLocationInfo: true });
      collect(parsed.childNodes, node.value, node.position?.start?.line ?? 1, found);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(fromMarkdown(content) as MdastNode);
  return found;
}
