import type { DocVersion } from "@coder/docs-config";
import { stripCodeTitle } from "@coder/docs-config";
import { getMDXComponents } from "@coder/docs-ui";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { DocsArticle } from "./article.js";
import { markdownTwinUrl } from "./llms.js";
import { type OpenGraphOptions, openGraphMetadata, sectionBadge } from "./open-graph.js";
import type { PageActionsOption } from "./page-actions.js";
import { pageNeighbours } from "./slim-tree.js";
import { resolveBody } from "./render-body.js";
import type { DocsSource, RenderBody } from "./types.js";
import {
  resolveSlug,
  versionBaseUrl,
  versionPrefix,
  versionStaticParams,
} from "./version-routing.js";

type DocsRouteProps = {
  params: Promise<{ slug?: string[] }>;
};

/**
 * Render mode. `static` prerenders every version (offline, in-product, or a
 * public site whose versions are all known at build). `server` additionally
 * allows on-demand refs (branch previews) via `dynamicParams`.
 */
export type DocsRenderMode = "static" | "server";

export interface VersionedDocsOptions {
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
   * synced `source_url`. `false` leaves it out. Defaults to true; a page synced
   * without a source link has none either way.
   */
  editLink?: boolean;
  /**
   * The Open Graph and Twitter card every page carries; refer to
   * `OpenGraphOptions`. Omitted, a page emits no card tags at all, which is
   * what an export whose readers cannot reach the image generator wants.
   */
  openGraph?: OpenGraphOptions;
  /** The versions to serve. Exactly one is `latest` (served at the site root). */
  versions: DocVersion[];
  /**
   * Resolve a version id to its Fumadocs `loader()` source. Each source must be
   * loaded with `baseUrl` set to the version's URL prefix (see `versionBaseUrl`)
   * so its page URLs and relative links carry the prefix; this factory maps the
   * shared catch-all params to each source's content slugs.
   */
  source: (versionId: string) => DocsSource | undefined;
  /** Render mode; defaults to `static`. */
  mode?: DocsRenderMode;
  /** Replaces or extends a page's rendered body; refer to `RenderBody`. */
  renderBody?: RenderBody;
  /** The feedback row, last in the article; omitted, the page has no row or slot. */
  feedback?: (page: { slug: string[]; version: DocVersion }) => ReactNode;
}

/**
 * Build the multi-version docs catch-all route from one Fumadocs source per
 * version. Returns the same route-module shape as `createDocsPage`
 * (`Page`, `generateStaticParams`, `generateMetadata`, `dynamicParams`), but it
 * resolves the `@version` prefix in the slug (mainline at the root), picks the
 * matching version's source, and generates params across every version.
 */
export function createVersionedDocs(options: VersionedDocsOptions) {
  const {
    versions,
    source,
    mode = "static",
    assetBasePath,
    pageActions,
    editLink,
    openGraph,
    renderBody,
    feedback,
  } = options;

  function pick(slug: string[] | undefined) {
    const resolved = resolveSlug(versions, slug);
    if (!resolved) return undefined;
    const versionSource = source(resolved.version.id);
    const page = versionSource?.getPage(resolved.slug);
    if (!versionSource || !page) return undefined;
    return { source: versionSource, page, version: resolved.version };
  }

  async function Page(props: DocsRouteProps) {
    const params = await props.params;
    const found = pick(params.slug);
    if (!found) notFound();

    const MDX = found.page.data.body;
    const { body, data } = await resolveBody(
      renderBody,
      found.source,
      found.version.id,
      found.page.slugs,
      assetBasePath,
      <MDX
        components={getMDXComponents(
          { a: createRelativeLink(found.source, found.page) },
          { assetBasePath },
        )}
      />,
      found.page.data,
    );
    return (
      <DocsArticle
        page={data}
        markdownUrl={markdownTwinUrl(versionPrefix(found.version), found.page.slugs, assetBasePath)}
        pageActions={pageActions}
        versionBase={versionBaseUrl(found.version)}
        hasRoute={(route) => found.source.getPage(route.split("/")) !== undefined}
        editLink={editLink}
        neighbours={pageNeighbours(found.source.pageTree, found.page.url)}
        feedback={feedback?.({ slug: found.page.slugs, version: found.version })}
      >
        {body}
      </DocsArticle>
    );
  }

  async function generateMetadata(props: DocsRouteProps): Promise<Metadata> {
    const params = await props.params;
    const found = pick(params.slug);
    if (!found) notFound();
    const title =
      found.page.data.title !== undefined ? stripCodeTitle(found.page.data.title) : undefined;
    const seoTitle = found.page.data.seo_title;
    return {
      title: seoTitle !== undefined ? { absolute: seoTitle } : title,
      description: found.page.data.description,
      ...openGraphMetadata(openGraph, {
        title,
        seoTitle,
        description: found.page.data.description,
        badge: sectionBadge(found.source, found.page.slugs),
        // The version prefix is part of the page's public URL; the base path
        // is not, since it is already the tail of `siteUrl`.
        segments: [...versionPrefix(found.version), ...found.page.slugs],
      }),
      // `<link rel="alternate" type="text/markdown">`: the page's plain-text
      // twin, so a reader that fetched the HTML finds it without knowing the
      // URL rule.
      alternates: {
        types: {
          "text/markdown": markdownTwinUrl(
            versionPrefix(found.version),
            found.page.slugs,
            assetBasePath,
          ),
        },
      },
    };
  }

  function generateStaticParams() {
    return versionStaticParams(versions, (version) => {
      const versionSource = source(version.id);
      return versionSource ? versionSource.generateParams().map((param) => param.slug) : [];
    });
  }

  return { Page, generateStaticParams, generateMetadata, dynamicParams: mode === "server" };
}
