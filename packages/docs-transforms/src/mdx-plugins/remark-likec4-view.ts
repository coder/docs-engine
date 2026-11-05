// Replace a `<div data-likec4-view="<view id>">…fallback…</div>` marker with
// `<LikeC4View viewId="<view id>">…fallback…</LikeC4View>`.
//
// The view itself is drawn in the browser by the LikeC4 web component bundle
// the sync generates from the corpus's `diagrams/*.c4` model (refer to
// apps/offlinedocs/scripts/likec4.mjs). The fallback children (normally the
// static image the diagram replaces) stay in the tree, so the search index and
// the Markdown twin keep them, and they render until the bundle has loaded or
// whenever it is missing.
//
// The marker grammar mirrors `data-releases-table`: the opener must be the
// whole raw html node, the view id is a conservative token so the attribute
// cannot smuggle markup, and a block that is not cleanly closed by a lone
// `</div>` is left alone (the sanitizer then strips the unknown attribute and
// the fallback renders as plain content), which is the safe miss.

import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { isHtml, type MdastNode } from "./mdast.js";

export const LIKEC4_VIEW_OPEN = /^\s*<div\s+data-likec4-view="([A-Za-z_][\w-]*)"\s*>/i;

function likec4View(viewId: string, children: MdastNode[]): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name: "LikeC4View",
    attributes: [{ type: "mdxJsxAttribute", name: "viewId", value: viewId }],
    children,
  } as unknown as MdastNode;
}

// The index of the node that closes the marker opened at `openIndex`, or null
// when the block is not cleanly closed by a lone `</div>`.
function markerEnd(children: MdastNode[], openIndex: number): number | null {
  const open = children[openIndex];
  if (!isHtml(open)) return null;
  const residual = open.value.replace(LIKEC4_VIEW_OPEN, "");
  if (residual.trim() !== "") return null;
  let depth = 1;
  for (let j = openIndex + 1; j < children.length; j++) {
    const node = children[j];
    if (!isHtml(node)) continue;
    const split = splitAtClosingDiv(node.value, depth);
    if (split.closed) return split.before.trim() === "" && split.after.trim() === "" ? j : null;
    depth += divDelta(node.value);
    if (!Number.isFinite(depth)) return null;
  }
  return null;
}

function transformList(nodes: MdastNode[]): MdastNode[] {
  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node)) {
      const match = LIKEC4_VIEW_OPEN.exec(node.value);
      const end = match ? markerEnd(nodes, i) : null;
      if (match && end !== null) {
        out.push(likec4View(match[1] as string, transformList(nodes.slice(i + 1, end))));
        i = end;
        continue;
      }
    }
    if (node.children) node.children = transformList(node.children);
    out.push(node);
  }
  return out;
}

export function remarkLikeC4View() {
  return (tree: MdastNode): void => {
    if (!tree.children) return;
    tree.children = transformList(tree.children);
  };
}
