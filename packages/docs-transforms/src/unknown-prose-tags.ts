import { MDX_COMPONENT_NAMES } from "@coder/docs-config";
import { fromMarkdown } from "mdast-util-from-markdown";
import { type DefaultTreeAdapterMap, html, parseFragment } from "parse5";
import { isHtml, type MdastNode } from "./mdx-plugins/mdast.js";
import { coderSanitizeSchema } from "./mdx-plugins/rehype-sanitize-coder-docs.js";

type ParsedNode = DefaultTreeAdapterMap["childNode"];
type Hit = { line: number; tag: string };

const SANITIZER_KEEPS = new Set((coderSanitizeSchema.tagNames ?? []).map((t) => t.toLowerCase()));
const KNOWN_HTML = new Set<string>(Object.values(html.TAG_NAMES));
const MAPPED_COMPONENTS = new Set<string>(MDX_COMPONENT_NAMES);
const SOURCE_TAG_NAME = /^<([A-Za-z][A-Za-z0-9-]*)/;

/** Collects hits and returns the name of a dropped `svg` or `math` root left open at the end. */
function collect(
  nodes: ParsedNode[],
  source: string,
  firstLine: number,
  found: Hit[],
): string | undefined {
  let open: string | undefined;
  for (const node of nodes) {
    if (!("tagName" in node)) continue;
    const loc = node.sourceCodeLocation;
    const name = loc ? SOURCE_TAG_NAME.exec(source.slice(loc.startOffset))?.[1] : undefined;
    const tag = name ?? node.tagName;
    const line = firstLine + (loc?.startLine ?? 1) - 1;
    // A dropped svg or math root takes its whole subtree with it.
    if (node.namespaceURI !== html.NS.HTML && !SANITIZER_KEEPS.has(node.tagName)) {
      found.push({ line, tag });
      const start = loc?.startTag;
      const selfClosing = start && source.slice(start.startOffset, start.endOffset).endsWith("/>");
      if (loc && !loc.endTag && !selfClosing) open = node.tagName;
      continue;
    }
    if (
      !SANITIZER_KEEPS.has(node.tagName) &&
      !KNOWN_HTML.has(node.tagName) &&
      !MAPPED_COMPONENTS.has(tag)
    ) {
      found.push({ line, tag });
    }
    open = collect(node.childNodes, source, firstLine, found) ?? open;
    if (node.tagName === "template" && "content" in node) {
      open = collect(node.content.childNodes, source, firstLine, found) ?? open;
    }
  }
  return open;
}

function scan(source: string, firstLine: number, found: Hit[]): string | undefined {
  const parsed = parseFragment(source, { sourceCodeLocationInfo: true });
  return collect(parsed.childNodes, source, firstLine, found);
}

/**
 * Every tag outside code that the sanitizer drops and that is neither an HTML element parse5
 * knows nor a component the engine maps, such as `<port>` written in prose: the reader never
 * sees it. Inline SVG or MathML the sanitizer drops is reported once, by its `svg` or `math`
 * root, even when Markdown splits it across several HTML nodes. Lines are 1-based in `content`.
 */
export function findUnknownProseTags(content: string): Hit[] {
  const found: Hit[] = [];
  const visit = (node: MdastNode): void => {
    let open: string | undefined;
    for (const child of node.children ?? []) {
      const line = child.position?.start?.line ?? 1;
      if (open !== undefined) {
        if (!isHtml(child)) continue;
        const close = new RegExp(`</${open}\\s*>`, "i").exec(child.value);
        if (!close) continue;
        const end = close.index + close[0].length;
        const skipped = child.value.slice(0, end).split("\n").length - 1;
        open = scan(child.value.slice(end), line + skipped, found);
      } else if (isHtml(child)) {
        open = scan(child.value, line, found);
      } else {
        visit(child);
      }
    }
  };
  visit(fromMarkdown(content) as MdastNode);
  return found;
}
