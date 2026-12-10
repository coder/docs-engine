import { stripCodeTitle } from "@coder/docs-config";
import { getMDXComponents } from "@coder/docs-ui";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocsArticle } from "./article.js";
import { markdownTwinUrl } from "./llms.js";
import { type OpenGraphOptions, openGraphMetadata, sectionBadge } from "./open-graph.js";
import type { PageActionsOption } from "./page-actions.js";
import { pageNeighbours } from "./slim-tree.js";
import { resolveBody } from "./render-body.js";
import type { DocsSource, RenderBody } from "./types.js";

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
   * Fumadocs' "Edit on GitHub" link at the end of each page, to the page's
   * synced `source_url`. `false` leaves it out (an air-gapped export). Defaults
   * to true; a page synced without a source link has none either way.
   */
  editLink?: boolean;
  /**
   * The Open Graph and Twitter card every page carries; refer to
   * `OpenGraphOptions`. Omitted, a page emits no card tags at all, which is
   * what an export whose readers cannot reach the image generator wants.
   */
  openGraph?: OpenGraphOptions;
  /** Replaces or extends a page's rendered body; refer to `RenderBody`. */
  renderBody?: RenderBody;
  /**
   * Whether page links the engine builds itself (a `renderBody` hook's
   * `hrefFor`) end in a slash, matching the host's Next `trailingSlash`
   * setting. Defaults to true.
   */
  trailingSlash?: boolean;
}

export function createDocsPage(source: DocsSource, options: DocsPageOptions = {}) {
  async function Page(props: DocsRouteProps) {
    const params = await props.params;
    const page = source.getPage(params.slug);
    if (!page) notFound();

    const MDX = page.data.body;
    const { body, data } = await resolveBody(
      options.renderBody,
      source,
      undefined,
      page.slugs,
      options.assetBasePath,
      <MDX
        components={getMDXComponents(
          {
            // Resolve relative inter-doc links against the current page.
            a: createRelativeLink(source, page),
          },
          { assetBasePath: options.assetBasePath },
        )}
      />,
      page.data,
      options.trailingSlash,
    );

    return (
      <DocsArticle
        page={data}
        markdownUrl={markdownTwinUrl([], page.slugs, options.assetBasePath)}
        pageActions={options.pageActions}
        versionBase=""
        hasRoute={(route) => source.getPage(route.split("/")) !== undefined}
        editLink={options.editLink}
        neighbours={pageNeighbours(source.pageTree, page.url)}
      >
        {body}
      </DocsArticle>
    );
  }

  async function generateMetadata(props: DocsRouteProps): Promise<Metadata> {
    const params = await props.params;
    const page = source.getPage(params.slug);
    if (!page) notFound();

    const title = page.data.title !== undefined ? stripCodeTitle(page.data.title) : undefined;
    const seoTitle = page.data.seo_title;
    return {
      title: seoTitle !== undefined ? { absolute: seoTitle } : title,
      description: page.data.description,
      ...openGraphMetadata(options.openGraph, {
        title,
        seoTitle,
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
