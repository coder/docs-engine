import assert from "node:assert/strict";
import test from "node:test";
import { DocsPage } from "fumadocs-ui/layouts/docs/page";
import { createDocsPage } from "./page.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";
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

test("a page hands Fumadocs the one-entry TOC: its own desktop list, and single for the popover", async () => {
  // The route's element tree is inspected without rendering it (the MDX body
  // is a stand-in): the page must be Fumadocs' DocsPage with the shared TOC
  // options and slots, so the desktop list is `TableOfContents` and the mobile
  // popover highlights one entry.
  const { Page } = createDocsPage(mockSource(["admin", "users"]));
  const element = (await Page({ params: Promise.resolve({ slug: ["admin", "users"] }) })) as {
    type: unknown;
    props: { tableOfContent?: { single?: boolean }; slots?: unknown };
  };
  assert.equal(element.type, DocsPage);
  assert.equal(element.props.tableOfContent?.single, true);
  assert.equal(element.props.tableOfContent, tableOfContent);
  assert.equal(element.props.slots, docsPageSlots);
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
