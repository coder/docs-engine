import assert from "node:assert/strict";
import test from "node:test";
import type { TOCItemType } from "fumadocs-core/toc";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { docsSource, renderInShell } from "../test/source.js";
import { DocsArticle, PAGE_FOOTER_CLASS } from "./article.js";
import { DocsShell } from "./shell.js";

const toc: TOCItemType[] = [
  { title: "Roles", url: "#roles", depth: 2 },
  { title: "Role precedence", url: "#role-precedence", depth: 4 },
  { title: "Next steps", url: "#next-steps", depth: 2 },
];

type ArticleProps = Omit<Parameters<typeof DocsArticle>[0], "children">;

const renderArticle = (props: ArticleProps) =>
  renderInShell(<DocsArticle {...props}>{null}</DocsArticle>);

const hrefs = (root: ParentNode, selector: string) =>
  [...root.querySelectorAll(`${selector} a[href^="#"]`)].map((a) => a.getAttribute("href"));

test("one depth-filtered TOC feeds both the sidebar list and the inline list", () => {
  const root = renderArticle({ page: { title: "Users", toc }, markdownUrl: "/admin/users.md" });
  assert.deepEqual(hrefs(root, "#nd-toc"), ["#roles", "#next-steps"]);
  assert.deepEqual(hrefs(root, "[data-inline-toc]"), ["#roles", "#next-steps"]);
});

test("the page's toc_depth raises the cap for both lists at once", () => {
  const root = renderArticle({
    page: { title: "Users", toc, toc_depth: 4 },
    markdownUrl: "/admin/users.md",
  });
  const all = ["#roles", "#role-precedence", "#next-steps"];
  assert.deepEqual(hrefs(root, "#nd-toc"), all);
  assert.deepEqual(hrefs(root, "[data-inline-toc]"), all);
});

test("the article renders no sticky TOC popover", () => {
  const root = renderArticle({ page: { title: "Users", toc }, markdownUrl: "/admin/users.md" });
  assert.ok(root.querySelector("#nd-toc"), "the article rendered its TOC");
  assert.equal(root.querySelector("[data-toc-popover]"), null);
});

const synced = {
  source_url: "https://github.com/coder/coder/blob/release/2.36/docs/admin/users.md",
  source_path: "docs/admin/users.md",
};

const editOnGithub = (root: ParentNode) =>
  [...root.querySelectorAll("a")].find((a) => a.textContent?.includes("Edit on GitHub"));

test("a synced page links its source as Edit on GitHub, ref and all", () => {
  const root = renderArticle({
    page: { title: "Users", toc, ...synced },
    markdownUrl: "/admin/users.md",
  });
  assert.equal(editOnGithub(root)?.getAttribute("href"), synced.source_url);
});

test("no edit link for a page synced without a source, or with editLink: false", () => {
  const unsynced = renderArticle({ page: { title: "Users", toc }, markdownUrl: "/admin/users.md" });
  assert.equal(editOnGithub(unsynced), undefined);
  const off = renderArticle({
    page: { title: "Users", toc, ...synced },
    markdownUrl: "/admin/users.md",
    editLink: false,
  });
  assert.equal(editOnGithub(off), undefined);
});

// Fumadocs' own sidebar list highlights from an IntersectionObserver, which
// never fires in jsdom; a highlight after a scroll is the article's own list.
test("the sidebar TOC highlights the heading the reader has scrolled to", async (t) => {
  let scrollY = 0;
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "scrollY", { get: () => scrollY, configurable: true });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: 4000,
    configurable: true,
  });
  window.history.replaceState(null, "", "/");
  for (const [id, top] of [
    ["roles", 500],
    ["next-steps", 1500],
  ] as const) {
    const heading = document.createElement("h2");
    heading.id = id;
    heading.getBoundingClientRect = () => DOMRect.fromRect({ y: top - scrollY });
    document.body.append(heading);
  }
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
  });
  await act(async () => {
    root.render(
      <DocsShell source={docsSource()}>
        <DocsArticle page={{ title: "Users", toc }} markdownUrl="/admin/users.md">
          {null}
        </DocsArticle>
      </DocsShell>,
    );
  });
  scrollY = 900;
  await act(async () => {
    window.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.deepEqual(hrefs(mount, "#nd-toc"), ["#roles", "#next-steps"]);
  const active = [...mount.querySelectorAll("#nd-toc a[data-active='true']")];
  assert.deepEqual(
    active.map((a) => a.getAttribute("href")),
    ["#roles"],
  );
});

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
