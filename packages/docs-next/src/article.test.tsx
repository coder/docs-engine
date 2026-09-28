import assert from "node:assert/strict";
import test from "node:test";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { DocsPage } from "fumadocs-ui/layouts/docs/page";
import { renderToFragment } from "../test/dom.js";
import { DocsArticle, PAGE_FOOTER_CLASS } from "./article.js";
import { InlineToc } from "./inline-toc.js";
import { DocsShell } from "./shell.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";
import type { DocsPageData, DocsSource } from "./types.js";

// These first tests inspect the article's element tree without rendering it;
// `shell.test.tsx` covers the TOC in the rendered markup. The state pill tests
// further down render the article.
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

// The pills are asserted on the rendered page: `DocsPage` reads the layout
// contexts `DocsShell` provides, so the article renders inside the shell, and
// its markup is parsed into a DOM.
const noFiles: VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] = [];
const shellSource: DocsSource = loader({ baseUrl: "/", source: { files: noFiles } });

function renderArticle(props: Omit<Parameters<typeof DocsArticle>[0], "children">) {
  return renderToFragment(
    <DocsShell source={shellSource}>
      <DocsArticle {...props}>{null}</DocsArticle>
    </DocsShell>,
  );
}

test("a page's states render as title pills directly under the h1, with the version's links", () => {
  const root = renderArticle({
    page: { title: "Users", toc, state: ["premium", "beta"] },
    markdownUrl: "/admin/users.md",
    versionBase: "/@2.36",
    hasRoute: (route) => route === "admin/licensing",
  });
  const title = root.querySelector("h1");
  assert.equal(title?.textContent, "Users");
  const pills = title?.nextElementSibling;
  assert.equal(pills?.getAttribute("data-state-pills"), "title", "the pills follow the title");
  const premium = pills?.querySelector('[data-state="premium"]');
  assert.equal(premium?.tagName, "A");
  assert.equal(premium?.getAttribute("href"), "/@2.36/admin/licensing");
  assert.equal(premium?.textContent, "Premium");
  const beta = pills?.querySelector('[data-state="beta"]');
  assert.equal(beta?.tagName, "SPAN", "the version holds no feature-stages page");
  assert.equal(beta?.textContent, "Beta");
});

test("a page without state renders no pills element at all", () => {
  for (const state of [undefined, []]) {
    const root = renderArticle({
      page: { title: "Users", toc, state },
      markdownUrl: "/admin/users.md",
    });
    assert.ok(root.querySelector("h1"), "the article rendered");
    assert.equal(root.querySelector("[data-state-pills]"), null, JSON.stringify(state));
    assert.equal(root.querySelector(".docs-state-pill"), null, JSON.stringify(state));
  }
});

test("the previous/next footer carries the class the theme styles it by", () => {
  const root = renderArticle({ page: { title: "Users", toc }, markdownUrl: "/admin/users.md" });
  const footers = root.querySelectorAll(`.${PAGE_FOOTER_CLASS}`);
  assert.equal(footers.length, 1);
  assert.equal(root.querySelector("#nd-page")?.contains(footers[0] ?? null), true);
});
