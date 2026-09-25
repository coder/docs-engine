import assert from "node:assert/strict";
import test from "node:test";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { renderToFragment } from "../test/dom.js";
import { DocsArticle } from "./article.js";
import { createDocsPage } from "./page.js";
import { DocsShell } from "./shell.js";
import type { DocsPageData, DocsSource } from "./types.js";

// A minimal Fumadocs loader stand-in: only the members `generateMetadata`
// reads. The factory is not run against a real Next runtime, so only the
// metadata it returns is asserted here.
function mockSource(slugs: string[]): DocsSource {
  return {
    getPage: (slug?: string[]) =>
      (slug ?? []).join("/") === slugs.join("/")
        ? { slugs, data: { title: "Users", description: "Manage users.", toc: [] } }
        : undefined,
    generateParams: () => [{ slug: slugs }],
    pageTree: { name: "", children: [] },
  } as unknown as DocsSource;
}

const metadataFor = (slugs: string[], assetBasePath?: string) =>
  createDocsPage(mockSource(slugs), { assetBasePath }).generateMetadata({
    params: Promise.resolve({ slug: slugs }),
  });

test("a page's metadata links its markdown twin as a text/markdown alternate", async () => {
  const metadata = await metadataFor(["admin", "users"], "/beta-docs");
  assert.equal(metadata.title, "Users");
  assert.equal(metadata.alternates?.types?.["text/markdown"], "/beta-docs/admin/users.md");
});

test("a page renders through DocsArticle with its own data", async () => {
  // The route's element tree is inspected without rendering it (the MDX body
  // is a stand-in): the page must be `DocsArticle`, which is where Fumadocs'
  // `DocsPage` gets the shared TOC options and slots (refer to
  // `article.test.tsx`), fed the page's data.
  const { Page } = createDocsPage(mockSource(["admin", "users"]));
  const element = (await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) })) as {
    type: unknown;
    props: { page?: { title?: string; toc?: unknown } };
  };
  assert.equal(element.type, DocsArticle);
  assert.equal(element.props.page?.title, "Users");
  assert.deepEqual(element.props.page?.toc, []);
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
  const source = {
    getPage: (slug?: string[]) =>
      (slug ?? []).join("/") === slugs.join("/")
        ? { slugs, data: { title: "`coder oauth2-provider dcr disable`", toc: [] } }
        : undefined,
    generateParams: () => [{ slug: slugs }],
    pageTree: { name: "", children: [] },
  } as unknown as DocsSource;
  const { Page, generateMetadata } = createDocsPage(source);
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: slugs }) });
  assert.equal(metadata.title, "coder oauth2-provider dcr disable");
  const element = (await Page({ params: Promise.resolve({ slug: slugs }) })) as {
    props: { page?: { title?: string } };
  };
  assert.equal(element.props.page?.title, "`coder oauth2-provider dcr disable`");
});

// A real loader over two pages, rendered inside the shell (`DocsPage` needs
// its layout contexts) and parsed by the jsdom test/jsdom-setup.mjs installs.
const body = () => <p>page content</p>;
const files: VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] = [
  {
    type: "page",
    path: "admin/users.md",
    data: { title: "Users", body, toc: [], state: ["premium", "beta"] },
  },
  { type: "page", path: "admin/licensing.md", data: { title: "Licensing", body, toc: [] } },
];

test("a root-served page links its state pills without a version prefix, to pages the site holds", async () => {
  const source: DocsSource = loader({ baseUrl: "/", source: { files } });
  const { Page } = createDocsPage(source);
  const page = await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) });
  const root = renderToFragment(<DocsShell source={source}>{page}</DocsShell>);
  const pills = root.querySelector("h1")?.nextElementSibling;
  assert.equal(pills?.getAttribute("data-state-pills"), "title");
  const premium = pills?.querySelector('[data-state="premium"]');
  assert.equal(premium?.tagName, "A");
  assert.equal(premium?.getAttribute("href"), "/admin/licensing");
  const beta = pills?.querySelector('[data-state="beta"]');
  assert.equal(beta?.tagName, "SPAN", "the site holds no feature-stages page");
});
