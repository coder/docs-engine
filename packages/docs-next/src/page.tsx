import { DocsBody, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { getMDXComponents } from "@coder/docs-ui";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { markdownTwinUrl } from "./llms.js";
import { type OpenGraphOptions, openGraphMetadata, sectionBadge } from "./open-graph.js";
import type { PageActionsOption } from "./page-actions.js";
import { PageHeader } from "./page-header.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";
import { pageToc } from "./toc.js";
import type { DocsSource } from "./types.js";

// The route renders an optional catch-all (`[[...slug]]`), so `slug` is
// `undefined` at the index and a path-segment array elsewhere. A Next app reads
// this from Next's generated `PageProps<"/[[...slug]]">`; a standalone library
// has no such global, so the params contract is declared explicitly here.
type DocsRouteProps = {
  params: Promise<{ slug?: string[] }>;
};

/**
 * Build the docs catch-all route for a source. Returns the async `Page` server
 * component plus the static-export metadata Next reads from the route module:
 * `generateStaticParams`, `generateMetadata`, and `dynamicParams`.
 */
export interface DocsPageOptions {
  /**
   * Base path the site is served under, applied to root-relative image URLs
   * and to the page's markdown-twin URL.
   */
  assetBasePath?: string;
  /**
   * The page-actions row under the description (Copy Markdown, Open); refer to
   * `PageActionsOption`. Defaults to the whole row.
   */
  pageActions?: PageActionsOption;
  /**
   * The Open Graph and Twitter card every page carries; refer to
   * `OpenGraphOptions`. Omitted, a page emits no card tags at all, which is
   * what an export whose readers cannot reach the image generator wants.
   */
  openGraph?: OpenGraphOptions;
}

export function createDocsPage(source: DocsSource, options: DocsPageOptions = {}) {
  async function Page(props: DocsRouteProps) {
    const params = await props.params;
    const page = source.getPage(params.slug);
    if (!page) notFound();

    const MDX = page.data.body;

    // The "On this page" list stops at h3 unless the page's frontmatter
    // raises the cap; the desktop list and the mobile popover both read this
    // prop, so filtering it here covers both (refer to `pageToc`).
    return (
      <DocsPage
        toc={pageToc(page.data.toc, { maxDepth: page.data.toc_depth })}
        full={page.data.full}
        tableOfContent={tableOfContent}
        slots={docsPageSlots}
      >
        <DocsTitle>{page.data.title}</DocsTitle>
        <PageHeader
          description={page.data.description}
          markdownUrl={markdownTwinUrl([], page.slugs, options.assetBasePath)}
          githubUrl={page.data.source_url}
          options={options.pageActions}
        />
        <DocsBody>
          <MDX
            components={getMDXComponents(
              {
                // Resolve relative inter-doc links against the current page.
                a: createRelativeLink(source, page),
              },
              { assetBasePath: options.assetBasePath },
            )}
          />
        </DocsBody>
      </DocsPage>
    );
  }

  async function generateMetadata(props: DocsRouteProps): Promise<Metadata> {
    const params = await props.params;
    const page = source.getPage(params.slug);
    if (!page) notFound();

    return {
      title: page.data.title,
      description: page.data.description,
      ...openGraphMetadata(options.openGraph, {
        title: page.data.title,
        description: page.data.description,
        badge: sectionBadge(source, page.slugs),
        segments: page.slugs,
      }),
      // `<link rel="alternate" type="text/markdown">`: the page's plain-text
      // twin, so a reader that fetched the HTML finds it without knowing the
      // URL rule.
      alternates: {
        types: { "text/markdown": markdownTwinUrl([], page.slugs, options.assetBasePath) },
      },
    };
  }

  function generateStaticParams() {
    return source.generateParams();
  }

  // A static export has no server, so every page is prerendered and there are
  // no on-demand params.
  return { Page, generateStaticParams, generateMetadata, dynamicParams: false as const };
}
