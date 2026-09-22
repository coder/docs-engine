import assert from "node:assert/strict";
import test from "node:test";
import { DocsPage } from "fumadocs-ui/layouts/docs/page";
import { DocsArticle } from "./article.js";
import { InlineToc } from "./inline-toc.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";

// The article's element tree is inspected without rendering it: `DocsPage`
// itself needs the layout contexts `DocsShell` provides, and `shell.test.tsx`
// covers the rendered markup.
type PageElement = {
  type: unknown;
  props: {
    toc?: unknown;
    tableOfContent?: { single?: boolean };
    tableOfContentPopover?: { enabled?: boolean };
    slots?: unknown;
    children?: { type?: unknown; props?: { items?: unknown } }[];
  };
};

const toc = [
  { title: "Roles", url: "#roles", depth: 2 },
  { title: "Role precedence", url: "#role-precedence", depth: 4 },
  { title: "Next steps", url: "#next-steps", depth: 2 },
];

const article = (page: { toc_depth?: number }) =>
  DocsArticle({
    page: { title: "Users", toc, ...page },
    markdownUrl: "/admin/users.md",
    children: null,
  }) as unknown as PageElement;

test("the article is DocsPage with the one-entry TOC options and slots, and no sticky popover", () => {
  const element = article({});
  assert.equal(element.type, DocsPage);
  assert.equal(element.props.tableOfContent, tableOfContent);
  assert.equal(element.props.tableOfContent?.single, true);
  assert.equal(element.props.slots, docsPageSlots);
  assert.equal(element.props.tableOfContentPopover?.enabled, false);
});

test("one depth-filtered TOC feeds both the sidebar list and the inline list", () => {
  const element = article({});
  assert.deepEqual(element.props.toc, [toc[0], toc[2]]);
  const inline = element.props.children?.find((child) => child?.type === InlineToc);
  assert.ok(inline, "the inline list is a child of DocsPage");
  assert.equal(inline.props?.items, element.props.toc);
});

test("the page's toc_depth raises the cap for both lists at once", () => {
  const element = article({ toc_depth: 4 });
  assert.deepEqual(element.props.toc, toc);
  const inline = element.props.children?.find((child) => child?.type === InlineToc);
  assert.equal(inline?.props?.items, element.props.toc);
});
