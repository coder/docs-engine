import assert from "node:assert/strict";
import test from "node:test";
import { docsSource, pageFile, renderInShell } from "../test/source.js";
import { createDocsPage } from "./page.js";
import type { DocsSource } from "./types.js";

const source = docsSource([
  pageFile("index.md", { title: "Home" }),
  pageFile("admin/users.md", {
    title: "Users",
    description: "Manage users.",
    toc: [{ title: "Roles", url: "#roles", depth: 2 }],
    state: ["premium", "beta"],
  }),
  pageFile("admin/licensing.md", { title: "Licensing" }),
]);

const metadataFor = (slugs: string[], assetBasePath?: string) =>
  createDocsPage(source, { assetBasePath }).generateMetadata({
    params: Promise.resolve({ slug: slugs }),
  });

async function renderPage(slug: string[]) {
  const { Page } = createDocsPage(source);
  return renderInShell(await Page({ params: Promise.resolve({ slug }) }), source);
}

test("a page's metadata links its markdown twin as a text/markdown alternate", async () => {
  const metadata = await metadataFor(["admin", "users"], "/beta-docs");
  assert.equal(metadata.title, "Users");
  assert.equal(metadata.alternates?.types?.["text/markdown"], "/beta-docs/admin/users.md");
});

test("a page renders its own title, description, TOC and body as a docs article", async () => {
  const root = await renderPage(["admin", "users"]);
  const article = root.querySelector("#nd-page");
  assert.ok(article, "the page renders as Fumadocs' docs page");
  assert.equal(article.querySelector("h1")?.textContent, "Users");
  assert.match(article.textContent ?? "", /Manage users\./);
  assert.deepEqual(
    [...article.querySelectorAll("[data-inline-toc] a")].map((a) => a.getAttribute("href")),
    ["#roles"],
  );
  assert.equal(article.querySelector("[data-toc-popover]"), null);
  assert.equal(article.querySelector(".prose p")?.textContent, "page content");
});

test("a synced page gets its Edit on GitHub link unless the host passes editLink: false", async () => {
  const synced = docsSource([
    pageFile("admin/users.md", {
      title: "Users",
      source_url: "https://github.com/coder/coder/blob/main/docs/admin/users.md",
      source_path: "docs/admin/users.md",
    }),
  ]);
  const editLinks = async (options?: { editLink?: boolean }) => {
    const { Page } = createDocsPage(synced, options);
    const root = renderInShell(
      await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) }),
      synced,
    );
    return [...root.querySelectorAll("a")].filter((a) => a.textContent?.includes("Edit on GitHub"))
      .length;
  };
  assert.equal(await editLinks(), 1);
  assert.equal(await editLinks({ editLink: false }), 0);
});

test("the twin of the home page is index.md, and the base path is optional", async () => {
  assert.equal(
    (await metadataFor([], "/beta-docs")).alternates?.types?.["text/markdown"],
    "/beta-docs/index.md",
  );
  assert.equal(
    (await metadataFor(["admin", "users"])).alternates?.types?.["text/markdown"],
    "/admin/users.md",
  );
});

test("a code title's <title>/OG metadata has its backticks stripped, while the H1 keeps the raw title", async () => {
  const slugs = ["reference", "cli", "oauth2-provider", "dcr", "disable"];
  const codeTitleSource = {
    getPage: (slug?: string[]) =>
      (slug ?? []).join("/") === slugs.join("/")
        ? { slugs, data: { title: "`coder oauth2-provider dcr disable`", toc: [] } }
        : undefined,
    generateParams: () => [{ slug: slugs }],
    pageTree: { name: "", children: [] },
  } as unknown as DocsSource;
  const { Page, generateMetadata } = createDocsPage(codeTitleSource);
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: slugs }) });
  assert.equal(metadata.title, "coder oauth2-provider dcr disable");
  const element = (await Page({ params: Promise.resolve({ slug: slugs }) })) as {
    props: { page?: { title?: string } };
  };
  assert.equal(element.props.page?.title, "`coder oauth2-provider dcr disable`");
});

test("a root-served page links its state pills without a version prefix, to pages the site holds", async () => {
  const root = await renderPage(["admin", "users"]);
  const pills = root.querySelector("h1")?.nextElementSibling;
  assert.equal(pills?.getAttribute("data-state-pills"), "title");
  const premium = pills?.querySelector('[data-state="premium"]');
  assert.equal(premium?.tagName, "A");
  assert.equal(premium?.getAttribute("href"), "/admin/licensing");
  const beta = pills?.querySelector('[data-state="beta"]');
  assert.equal(beta?.tagName, "SPAN", "the site holds no feature-stages page");
});

test("a page's footer names and describes its neighbours from the full tree, not the slim client one", async () => {
  // The footer reads `neighbours` (`pageNeighbours`, resolved server-side from
  // the full tree); dropping that wiring falls back to Fumadocs' client path
  // over the slim tree, which has no descriptions.
  const withNeighbours = docsSource([
    pageFile("admin/licensing.md", { title: "Licensing", description: "Manage your license." }),
    pageFile("admin/tokens.md", { title: "Tokens" }),
    pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
  ]);
  const { Page } = createDocsPage(withNeighbours);
  const page = await Page({ params: Promise.resolve({ slug: ["admin", "tokens"] }) });
  const root = renderInShell(page, withNeighbours);
  const footer = root.querySelector("#nd-page > footer");
  assert.ok(footer, "the article ends in its footer");
  const previous = footer.querySelector('a[href="/admin/licensing"]');
  const next = footer.querySelector('a[href="/admin/users"]');
  assert.equal(previous?.textContent?.includes("Manage your license."), true);
  assert.equal(next?.textContent?.includes("Manage users."), true);
});

test("a page's seo_title replaces its whole <title>, not its H1", async () => {
  const seoTitle = "FAQ: code-server config, install extensions & more | code-server Docs";
  const own = docsSource([pageFile("FAQ.md", { title: "FAQ", seo_title: seoTitle })]);
  const { Page, generateMetadata } = createDocsPage(own);
  const params = { params: Promise.resolve({ slug: ["FAQ"] }) };
  assert.deepEqual((await generateMetadata(params)).title, { absolute: seoTitle });
  const root = renderInShell(await Page(params), own);
  assert.equal(root.querySelector("h1")?.textContent, "FAQ");
  assert.equal((await metadataFor(["admin", "users"])).title, "Users");
});

const feedbackSource = docsSource([
  pageFile("admin/licensing.md", { title: "Licensing", description: "Manage your license." }),
  pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
  pageFile("admin/tokens.md", { title: "Tokens", description: "Manage tokens." }),
]);

test("the feedback node is the last thing in the article, after the pager, in a reserved slot", async () => {
  const { Page } = createDocsPage(feedbackSource, {
    feedback: ({ slug }) => <p id="fb">{slug.join("/")}</p>,
  });
  const root = renderInShell(
    await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) }),
    feedbackSource,
  );
  const article = root.querySelector("#nd-page");
  const footer = root.querySelector("#nd-page > footer");
  const slot = root.querySelector("#nd-page > [data-feedback-slot]");
  assert.ok(article && footer && slot, "the article, its pager and the feedback slot render");
  assert.ok(footer.querySelector("a"), "the pager has neighbours");
  assert.equal(slot.querySelector("#fb")?.textContent, "admin/users");
  assert.equal(article.lastElementChild, slot);
  assert.equal(footer.nextElementSibling, slot);
  assert.equal(slot.classList.contains("print:hidden"), true);
});

test("with no feedback option the page renders no feedback slot and keeps its pager last", async () => {
  const { Page } = createDocsPage(feedbackSource);
  const root = renderInShell(
    await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) }),
    feedbackSource,
  );
  assert.equal(root.querySelector("[data-feedback-slot]"), null);
  const article = root.querySelector("#nd-page");
  assert.equal(article?.lastElementChild?.tagName, "FOOTER");
});

test("a page with no neighbours still ends in the feedback slot", async () => {
  const own = docsSource([pageFile("only.md", { title: "Only" })]);
  const { Page } = createDocsPage(own, { feedback: () => <p id="fb">row</p> });
  const root = renderInShell(await Page({ params: Promise.resolve({ slug: ["only"] }) }), own);
  assert.equal(
    root.querySelector("#nd-page")?.lastElementChild?.getAttribute("data-feedback-slot"),
    "",
  );
});
