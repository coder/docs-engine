import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { getMDXComponents } from "@coder/docs-ui";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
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
  /** Base path the site is served under, applied to root-relative image URLs. */
  assetBasePath?: string;
}

export function createDocsPage(source: DocsSource, options: DocsPageOptions = {}) {
  async function Page(props: DocsRouteProps) {
    const params = await props.params;
    const page = source.getPage(params.slug);
    if (!page) notFound();

    const MDX = page.data.body;

    return (
      <DocsPage toc={page.data.toc} full={page.data.full}>
        <DocsTitle>{page.data.title}</DocsTitle>
        <DocsDescription>{page.data.description}</DocsDescription>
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
    };
  }

  function generateStaticParams() {
    return source.generateParams();
  }

  // A static export has no server, so every page is prerendered and there are
  // no on-demand params.
  return { Page, generateStaticParams, generateMetadata, dynamicParams: false as const };
}
