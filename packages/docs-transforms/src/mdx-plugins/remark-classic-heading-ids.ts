// Give every heading the id the classic coder.com/docs renderer gave it
// (rehype-slug over the rendered heading, one slugger per page), so inbound
// `#fragment` links keep landing after the tabs and steps transforms rewrite
// the headings. Runs before those transforms, which read `classicHeadingId`.

import GithubSlugger, { slug } from "github-slugger";
import { raw } from "hast-util-raw";
import { toString as hastToString } from "hast-util-to-string";
import { toHast } from "mdast-util-to-hast";
import type { MdastNode } from "./mdast.js";

const SYNC_STEP_ID = /\s*\[#(step-\d+(?:-[^\]]*)?)\]\s*\[step\]\s*$/;
const STEP_TAG = /\s*\[step\]\s*$/;

// The text rehype-slug saw, through the classic site's own remark-rehype and rehype-raw.
export function classicHeadingText(node: MdastNode): string {
  const hast = toHast(node as Parameters<typeof toHast>[0], { allowDangerousHtml: true });
  return hastToString(raw(hast));
}

// Moves the sync's `[#step-n-title]` out of a step heading's text; any other `[#id]` stays text.
export function takeSyncStepId(heading: MdastNode): string | null {
  const last = heading.children?.at(-1);
  if (last?.type !== "text") return null;
  const value = last.value ?? "";
  const match = SYNC_STEP_ID.exec(value);
  const id = match?.[1];
  if (match === null || id === undefined || slug(id) !== id) return null;
  last.value = `${value.slice(0, match.index)} [step]`;
  return id;
}

// The id a heading carries, as set by `remarkClassicHeadingIds`.
export function classicHeadingId(heading: MdastNode): string | undefined {
  const data = heading.data as { hProperties?: { id?: unknown } } | undefined;
  const id = data?.hProperties?.id;
  return typeof id === "string" ? id : undefined;
}

export function setClassicHeadingId(heading: MdastNode, id: string): void {
  const data = (heading.data ??= {}) as { hProperties?: Record<string, unknown> };
  data.hProperties = { ...data.hProperties, id };
}

export function visitHeadings(node: MdastNode, cb: (heading: MdastNode) => void): void {
  if (node.type === "heading") cb(node);
  for (const child of node.children ?? []) visitHeadings(child, cb);
}

export function remarkClassicHeadingIds() {
  return (tree: MdastNode): void => {
    const slugger = new GithubSlugger();
    visitHeadings(tree, (heading) => {
      const custom = takeSyncStepId(heading);
      const id = custom ?? slugger.slug(classicHeadingText(heading).replace(STEP_TAG, ""));
      if (custom) slugger.slug(custom);
      setClassicHeadingId(heading, id);
    });
  };
}
