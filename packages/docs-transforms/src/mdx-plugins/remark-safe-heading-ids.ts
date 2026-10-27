// A heading id is a bare page-level name, and the browser exposes an element
// whose id matches a script's global (`self.__next_f`) as that global, which
// breaks the bootstrap that reads it. Headings whose slug starts with `__next`
// (Next.js's bootstrap globals) get the same `user-content-` prefix the
// sanitizer gives raw HTML ids; other `__` slugs, such as the corpus's
// `__host-prefix-cookies`, keep their URLs. Runs right
// after fumadocs' remarkHeading, so everything built from the id (the table of
// contents, the search structure, in-page links) sees the final value.

import type { MdastNode } from "./mdast.js";

export const HEADING_ID_PREFIX = "user-content-";

// Slugs are lowercase, so only the lowercase bootstrap globals can be hit.
const RESERVED_HEADING_ID = /^__next/;

export function safeHeadingId(id: string): string {
  return RESERVED_HEADING_ID.test(id) ? `${HEADING_ID_PREFIX}${id}` : id;
}

function visit(node: MdastNode): void {
  if (node.type === "heading") {
    const props = (node.data as { hProperties?: { id?: unknown } } | undefined)?.hProperties;
    if (typeof props?.id === "string") props.id = safeHeadingId(props.id);
    return;
  }
  for (const child of node.children ?? []) visit(child);
}

export function remarkSafeHeadingIds() {
  return (tree: MdastNode): void => {
    visit(tree);
  };
}
