import { twinHref } from "../processed-markdown.js";
import type { MdastNode } from "./mdast.js";
import {
  type ReplaceSource,
  type SourceFile,
  type SourceNode,
  ownReplaceSource,
} from "./source-edit.js";

interface UrlEdit {
  start: number;
  end: number;
  next: string;
}

/** The source range of a link, image or definition URL, and the URL under the base path. */
function urlEdit(
  node: MdastNode,
  source: string,
  basePath: string,
  trailingSlash: boolean,
): UrlEdit | undefined {
  if (node.type !== "link" && node.type !== "image" && node.type !== "definition") return;
  const url = node.url;
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (typeof url !== "string" || url === "" || start === undefined || end === undefined) return;
  const next = twinHref(basePath, url, trailingSlash);
  const raw = source.slice(start, end);
  const at =
    node.type === "definition"
      ? raw.indexOf(url, Math.max(raw.indexOf("]:"), 0))
      : raw.lastIndexOf(url);
  if (next === url || at === -1) return;
  return { start: start + at, end: start + at + url.length, next };
}

/** Markdown with every root-relative link under the base path, in the page form `twinHref` gives it. */
export function withBasePath(
  source: string,
  tree: MdastNode,
  basePath: string,
  trailingSlash = true,
): string {
  const edits: UrlEdit[] = [];
  const visit = (node: MdastNode): void => {
    const edit = urlEdit(node, source, basePath, trailingSlash);
    if (edit) edits.push(edit);
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, e) => text.slice(0, e.start) + e.next + text.slice(e.end), source);
}

// Fumadocs' Markdown snapshot slices the authored source, so a link's URL is
// rewritten by editing its source range. Reference links carry their URL on
// the definition.
export function remarkTwinBasePath({
  basePath,
  trailingSlash = true,
  replaceSource = ownReplaceSource,
}: {
  basePath: string;
  trailingSlash?: boolean;
  replaceSource?: ReplaceSource;
}) {
  return (tree: MdastNode, file: SourceFile): void => {
    const source = String(file);
    const visit = (node: MdastNode): void => {
      const edit = urlEdit(node, source, basePath, trailingSlash);
      if (edit) {
        const target = node as SourceNode;
        replaceSource(file, target, (s) => {
          s.edit(edit.start, edit.end, edit.next, target);
          return s.stringify(target);
        });
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}
