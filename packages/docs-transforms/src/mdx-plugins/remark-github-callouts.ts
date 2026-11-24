// Convert GitHub-style alerts (`> [!NOTE]`) into Fumadocs `Callout` components.
// Runs at the mdast level; walks the tree manually rather than via
// `unist-util-visit`, which is not guaranteed to resolve under pnpm here.

import type { MdastNode } from "./mdast.js";
import {
  type ReplaceSource,
  type SourceFile,
  type SourceNode,
  ownReplaceSource,
} from "./source-edit.js";

const ALERTS = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;
type GithubAlert = (typeof ALERTS)[number];
const ALERT_KINDS = ALERTS.join("|");

// The marker as written, with the line break and quote prefix after it.
const SOURCE_MARKER = new RegExp(`^\\[!(?:${ALERT_KINDS})\\][ \\t]*(?:\\r?\\n[ \\t]*>[ \\t]*)?`);

// GitHub alert -> Fumadocs Callout `type`.
const TYPE_MAP: Record<GithubAlert, string> = {
  NOTE: "info",
  TIP: "success",
  IMPORTANT: "idea",
  WARNING: "warn",
  CAUTION: "error",
};

const LABEL_MAP: Record<GithubAlert, string> = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  WARNING: "Warning",
  CAUTION: "Caution",
};

// Strict on purpose: matches only GitHub's canonical marker (uppercase, no space after `!`).
const MARKER = new RegExp(`^\\[!(${ALERT_KINDS})\\]\\s*`);

function toCallout(
  blockquote: MdastNode,
  file: SourceFile | undefined,
  replaceSource: ReplaceSource,
): MdastNode | null {
  const firstParagraph = blockquote.children?.[0];
  if (!firstParagraph || firstParagraph.type !== "paragraph" || !firstParagraph.children) {
    return null;
  }

  const firstText = firstParagraph.children[0];
  if (!firstText || firstText.type !== "text" || typeof firstText.value !== "string") {
    return null;
  }

  const match = MARKER.exec(firstText.value);
  if (!match) return null;
  const kind = match[1] as GithubAlert;

  // Search records are sliced from the authored source, marker included.
  const start = firstText.position?.start?.offset;
  const end = firstText.position?.end?.offset;
  const marker =
    !file || start === undefined ? null : SOURCE_MARKER.exec(String(file).slice(start));
  if (file && marker && start !== undefined && end !== undefined) {
    const from = start + marker[0].length;
    replaceSource(file, firstText as SourceNode, (s) => s.slice(from, end), "search");
  }

  firstText.value = firstText.value.slice(match[0].length);
  if (firstText.value === "") {
    firstParagraph.children.shift();
    // A hard line break sometimes follows the marker; drop it too.
    if (firstParagraph.children[0]?.type === "break") {
      firstParagraph.children.shift();
    }
  }
  if (firstParagraph.children.length === 0) {
    blockquote.children?.shift();
  }

  return {
    type: "mdxJsxFlowElement",
    name: "Callout",
    attributes: [
      { type: "mdxJsxAttribute", name: "type", value: TYPE_MAP[kind] },
      { type: "mdxJsxAttribute", name: "title", value: LABEL_MAP[kind] },
    ],
    children: blockquote.children ?? [],
  };
}

function walk(node: MdastNode, file: SourceFile | undefined, replaceSource: ReplaceSource): void {
  if (!node.children) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i] as MdastNode;
    if (child.type === "blockquote") {
      const callout = toCallout(child, file, replaceSource);
      if (callout) {
        node.children[i] = callout;
        walk(callout, file, replaceSource); // handle nested alerts inside the callout body
        continue;
      }
    }
    walk(child, file, replaceSource);
  }
}

export function remarkGithubCallouts({
  replaceSource = ownReplaceSource,
}: { replaceSource?: ReplaceSource } = {}) {
  return (tree: MdastNode, file?: SourceFile): void => {
    walk(tree, file, replaceSource);
  };
}
