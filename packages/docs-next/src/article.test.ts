import assert from "node:assert/strict";
import test from "node:test";
import { StateBadges } from "@coder/docs-ui";
import { DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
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

test("a page's states render as title pills directly under the h1, with the version's links", () => {
  const hasRoute = (route: string) => route === "admin/licensing";
  const element = DocsArticle({
    page: { title: "Users", toc, state: ["premium", "beta"] },
    markdownUrl: "/admin/users.md",
    versionBase: "/@2.36",
    hasRoute,
    children: null,
  }) as unknown as PageElement;
  const children = element.props.children ?? [];
  const title = children.findIndex((child) => child?.type === DocsTitle);
  const pills = children.findIndex((child) => child?.type === StateBadges);
  assert.ok(title >= 0, "the title is a child of DocsPage");
  assert.equal(pills, title + 1, "the pills follow the title directly");
  const props = children[pills]?.props as
    | { states?: unknown; variant?: unknown; versionBase?: unknown; hasRoute?: unknown }
    | undefined;
  assert.deepEqual(props?.states, ["premium", "beta"]);
  assert.equal(props?.variant, "title");
  assert.equal(props?.versionBase, "/@2.36");
  assert.equal(props?.hasRoute, hasRoute);
});

test("a page without state renders no pills element at all", () => {
  for (const state of [undefined, []]) {
    const element = DocsArticle({
      page: { title: "Users", toc, state },
      markdownUrl: "/admin/users.md",
      children: null,
    }) as unknown as PageElement;
    assert.equal(
      element.props.children?.some((child) => child?.type === StateBadges),
      false,
      JSON.stringify(state),
    );
  }
});
