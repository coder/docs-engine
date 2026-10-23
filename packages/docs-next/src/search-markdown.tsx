"use client";
import { createMarkdownRenderer } from "fumadocs-core/content/md";
import { SearchDialogListItem } from "fumadocs-ui/components/dialog/search";
import type { ComponentProps, ReactNode } from "react";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string };
};

type Token = MdNode | "open" | "close";

const MARK_TAG = /(<\/?mark>)/;

// Pair the highlighter's `<mark>` and `</mark>` into one mark element and turn
// every other raw HTML into text. The highlighter writes each text node back
// as raw HTML, so an `html` node here is never trusted.
function neutralizeHtml(parent: MdNode): void {
  const tokens: Token[] = [];
  for (const child of parent.children ?? []) {
    if (child.type !== "html") {
      neutralizeHtml(child);
      tokens.push(child);
      continue;
    }
    for (const part of (child.value ?? "").split(MARK_TAG)) {
      if (part === "<mark>") tokens.push("open");
      else if (part === "</mark>") tokens.push("close");
      else if (part) tokens.push({ type: "text", value: part });
    }
  }
  const children: MdNode[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as Token;
    if (token === "close") {
      children.push({ type: "text", value: "</mark>" });
    } else if (token === "open") {
      const close = tokens.indexOf("close", i + 1);
      const nextOpen = tokens.indexOf("open", i + 1);
      if (close === -1 || (nextOpen !== -1 && nextOpen < close)) {
        children.push({ type: "text", value: "<mark>" });
      } else {
        children.push({
          type: "highlight",
          data: { hName: "mark" },
          children: tokens.slice(i + 1, close) as MdNode[],
        });
        i = close;
      }
    } else {
      children.push(token);
    }
  }
  if (parent.children) parent.children = children;
}

function remarkInertHighlight() {
  return (tree: MdNode) => neutralizeHtml(tree);
}

// Mirrors the element styling of fumadocs-ui's search dialog markdown
// components (dialog/search.js, 16.15.14), minus raw-HTML and custom elements.
const components = {
  mark: (props: ComponentProps<"mark">) => (
    <span {...props} className="text-fd-primary underline" />
  ),
  a: "span",
  img: () => null,
  p: (props: ComponentProps<"p">) => <p {...props} className="min-w-0" />,
  strong: (props: ComponentProps<"strong">) => (
    <strong {...props} className="text-fd-accent-foreground font-medium" />
  ),
  code: (props: ComponentProps<"code">) => (
    <code
      {...props}
      className="border rounded-md px-px bg-fd-secondary text-fd-secondary-foreground"
    />
  ),
} as const;

// No `allowDangerousHtml` and no `rehype-raw`: index text never becomes elements.
const renderer = createMarkdownRenderer({ remarkPlugins: [remarkInertHighlight] });

/** Renders a highlighted search hit; only the highlighter's `<mark>` becomes an element. */
export function renderSearchMarkdown(content: string): ReactNode {
  return <renderer.Markdown components={components}>{content}</renderer.Markdown>;
}

/** fumadocs' search result item with `renderSearchMarkdown` in place of its raw-HTML renderer. */
export function SearchResultItem(props: ComponentProps<typeof SearchDialogListItem>) {
  return <SearchDialogListItem {...props} renderMarkdown={renderSearchMarkdown} />;
}
