// Convert raw `<details>`/`<summary>` HTML blocks into Fumadocs `Accordions`.
// In the plain-Markdown pipeline these arrive as separate raw `html` mdast
// nodes; this lifts the summary into a title and wraps the body in an Accordion.

import { parseEntities } from "parse-entities";
import { isHtml, type MdastNode } from "./mdast.js";

// Recognized only when `<details>`/`</details>` are clean sibling raw-HTML nodes;
// trailing markup (`</details><br>`) or a nested `<details>` fall back to a native disclosure.
const DETAILS_OPEN = /^<details\b[^>]*>/i;
const DETAILS_CLOSE = /<\/details>\s*$/i;
const SUMMARY_OPEN = /<summary\b/gi;
const SUMMARY_CLOSE = /<\/summary>/gi;

// The first `<summary ...>...</summary>` in `html`, with the offset and length
// of the whole element and its inner markup. Linear: a candidate that has no
// `>` or no `</summary>` after it means no later candidate has one either, so
// the scan stops there instead of retrying from every `<summary`.
function findSummary(html: string): { index: number; length: number; inner: string } | null {
  SUMMARY_OPEN.lastIndex = 0;
  const open = SUMMARY_OPEN.exec(html);
  if (!open) return null;
  const gt = html.indexOf(">", open.index + open[0].length);
  if (gt === -1) return null;
  SUMMARY_CLOSE.lastIndex = gt + 1;
  const close = SUMMARY_CLOSE.exec(html);
  if (!close) return null;
  return {
    index: open.index,
    length: close.index + close[0].length - open.index,
    inner: html.slice(gt + 1, close.index),
  };
}

// The summary is raw HTML but the emitted `title` attribute is plain text, so
// character references are decoded after tag stripping (decoding first would
// let `&lt;code&gt;` be stripped as a tag; not decoding renders the entity
// text literally, diverging from GitHub).
export function stripTags(html: string): string {
  // A single left-to-right scan, tracking each open "<" on a stack. ">" closes
  // the innermost pending "<", dropping that span when non-empty and clean, or
  // keeping both delimiters literally otherwise, matching the same fixed point
  // as repeatedly matching /<[^<>]+>/ without its quadratic passes.
  const out: string[] = [];
  const stack: { start: number; dirty: boolean }[] = [];
  for (const c of html) {
    if (c === "<") {
      stack.push({ start: out.length, dirty: false });
      out.push(c);
    } else if (c === ">") {
      const frame = stack.pop();
      if (!frame) {
        out.push(c);
        continue;
      }
      if (out.length - (frame.start + 1) >= 1 && !frame.dirty) {
        out.length = frame.start;
      } else {
        out.push(c);
        const parent = stack[stack.length - 1];
        if (parent) parent.dirty = true;
      }
    } else {
      out.push(c);
    }
  }
  return parseEntities(out.join("").replace(/\s+/g, " ").trim());
}

type Built = { node: MdastNode; endIndex: number };

function buildAccordion(children: MdastNode[], startIndex: number): Built | null {
  const openNode = children[startIndex];
  if (!isHtml(openNode)) return null;

  let title: string | null = null;
  let contentStart = startIndex + 1;
  // Content that follows `</summary>` inside the opener (or the separate summary
  // node) shares its raw-HTML node with the delimiter; keep it as lead content.
  // Re-injected nodes carry no `position`, since they are a slice of an existing
  // node rather than a parsed range.
  let leadResidual = "";

  const inline = findSummary(openNode.value);
  if (inline) {
    // `<details>` and `<summary>...</summary>` share one html node.
    title = stripTags(inline.inner);
    leadResidual = openNode.value.slice(inline.index + inline.length);
  } else {
    // `<summary>...</summary>` is the next html node.
    const next = children[startIndex + 1];
    if (!isHtml(next)) return null;
    const match = findSummary(next.value);
    if (!match) return null;
    title = stripTags(match.inner);
    leadResidual = next.value.slice(match.index + match.length);
    contentStart = startIndex + 2;
  }

  const content: MdastNode[] = [];

  // The lead residual can hold the closing `</details>` when the whole block is
  // one raw-HTML node. Resolve that here so the search below cannot bind to a
  // later, unrelated `</details>` and swallow the content in between. Trailing
  // markup after the close tag falls back to a native disclosure, as it does for
  // a separate close node.
  if (leadResidual.includes("</details>")) {
    if (!DETAILS_CLOSE.test(leadResidual)) return null;
    const before = leadResidual.replace(DETAILS_CLOSE, "");
    if (before.trim()) content.push({ type: "html", value: before });
    return { node: accordion(title, content), endIndex: contentStart - 1 };
  }

  let endIndex = -1;
  let closeNode: (MdastNode & { value: string }) | null = null;
  for (let j = contentStart; j < children.length; j++) {
    const node = children[j];
    // Nested <details> would need depth-tracking; bail so it falls back to native disclosure.
    if (isHtml(node) && DETAILS_OPEN.test(node.value.trim())) {
      return null;
    }
    if (isHtml(node) && DETAILS_CLOSE.test(node.value.trim())) {
      endIndex = j;
      closeNode = node;
      break;
    }
  }
  if (endIndex === -1 || !closeNode) return null;

  // The close node may hold real content before its trailing `</details>` (one
  // node when no blank line precedes the close tag). Split at the tag boundary
  // and re-inject that content instead of dropping the whole node.
  const trailResidual = closeNode.value.replace(DETAILS_CLOSE, "");

  if (leadResidual.trim()) content.push({ type: "html", value: leadResidual });
  for (let j = contentStart; j < endIndex; j++) content.push(children[j] as MdastNode);
  if (trailResidual.trim()) content.push({ type: "html", value: trailResidual });

  return { node: accordion(title, content), endIndex };
}

function accordion(title: string | null, content: MdastNode[]): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name: "Accordions",
    attributes: [{ type: "mdxJsxAttribute", name: "type", value: "single" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "Accordion",
        attributes: [{ type: "mdxJsxAttribute", name: "title", value: title ?? "" }],
        children: content,
      },
    ],
  };
}

function transform(parent: MdastNode): void {
  if (!parent.children) return;
  for (const child of parent.children) transform(child);

  const out: MdastNode[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const node = parent.children[i] as MdastNode;
    if (isHtml(node) && DETAILS_OPEN.test(node.value.trim())) {
      const built = buildAccordion(parent.children, i);
      if (built) {
        out.push(built.node);
        i = built.endIndex;
        continue;
      }
    }
    out.push(node);
  }
  parent.children = out;
}

export function remarkDetailsAccordion() {
  return (tree: MdastNode): void => {
    transform(tree);
  };
}
