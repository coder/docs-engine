import assert from "node:assert/strict";
import test from "node:test";
import { DocsArticle } from "./article.js";
import { createDocsPage } from "./page.js";
import type { DocsSource } from "./types.js";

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
  // `article.test.ts`), fed the page's data.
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

test("a root-served page tells the article it has no version prefix and which routes exist", async () => {
  const { Page } = createDocsPage(mockSource(["admin", "licensing"]));
  const element = (await Page({ params: Promise.resolve({ slug: ["admin", "licensing"] }) })) as {
    props: { versionBase?: string; hasRoute?: (route: string) => boolean };
  };
  assert.equal(element.props.versionBase, "");
  assert.equal(element.props.hasRoute?.("admin/licensing"), true);
  assert.equal(element.props.hasRoute?.("install/releases/feature-stages"), false);
});
