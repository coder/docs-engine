import type { LoaderOutput, Meta, Page, PageData } from "fumadocs-core/source";
import type { ReactNode } from "react";
import type { TableOfContents } from "fumadocs-core/toc";
import type { MDXContent } from "mdx/types";

/**
 * The page data a docs page exposes to the renderer. Extends Fumadocs' base
 * `PageData` (title/description/...) with the compiled-MDX fields the page
 * route reads: the MDX body component, the table of contents, and the
 * full-width flag. A consumer's `fumadocs-mdx` source produces these fields
 * (plus its own frontmatter), so its loader output is assignable to this.
 */
export interface DocsPageData extends PageData {
  body: MDXContent;
  toc: TableOfContents;
  full?: boolean;
  /**
   * The page's post-rendered Markdown, which `fumadocs-mdx` adds to every page
   * of a collection configured with
   * `postprocess: { includeProcessedMarkdown: true }`. Declared optional so a
   * loader output without it stays assignable to this type; the routes that
   * serve the markdown twins name the missing collection option instead of
   * publishing empty files.
   */
  getText?: (type: "raw" | "processed") => Promise<string>;
  /**
   * The page's source file in the upstream repository, injected by the sync
   * when it is given a source-link resolver. Optional: a corpus synced without
   * one renders the page without its "Edit on GitHub" link.
   */
  source_url?: string;
  /**
   * The repo-relative path `source_url` points at (`docs/admin/users.md`),
   * recorded beside it so the URL can be split at its ref even when the ref
   * holds a slash.
   */
  source_path?: string;
  /**
   * The deepest heading level the page's "On this page" list shows, from the
   * page's `toc_depth` frontmatter (an integer from 2 to 6, which
   * `coderPageSchema` enforces). Optional: without it the factories cap the
   * list at `DEFAULT_TOC_DEPTH` (h2 and h3).
   */
  toc_depth?: number;
  /**
   * The page's manifest `state` list (`["premium"]`, `["early access"]`,
   * `["beta"]`, ...), injected by the sync from the manifest node and held to
   * the known values by `coderPageSchema`. Optional: most pages have none.
   */
  state?: string[];
  /**
   * The page's tree label (sidebar, breadcrumbs, prev/next footer), when it
   * differs from `title`. The sync writes this only when the manifest node's
   * own title is itself a code title (`` `disable` ``, see `isCodeTitle` in
   * `@coder/docs-config`) and differs from the page's title (`` `coder
   * oauth2-provider dcr disable` ``): the CLI reference hierarchy's leaf
   * pages, whose title is their full command but whose tree label is only
   * their own name. `navTitlePlugin` in `@coder/docs-next` reads this.
   * Optional: most pages have none, and keep `title` as their tree label too.
   */
  nav_title?: string;
  /**
   * The page's whole document `<title>` (and `og:title`/`twitter:title`),
   * used as is with no site title template. The sync writes it from its
   * `seoTitles` option. Optional: the H1, tree label, search record and
   * Markdown twin always use `title`.
   */
  seo_title?: string;
}

/**
 * A docs source: the object returned by Fumadocs'
 * `loader()`. The building blocks in this package accept this type, so the
 * consumer owns `source.config.ts` and the `fumadocs-mdx` wiring.
 *
 * `ReturnType<typeof loader>` resolves the page data to the bare `PageData`
 * (loader's input type parameter falls back to its `StaticSource` constraint,
 * whose `pageData` is the base `PageData`), which lacks `body`/`toc`/`full`.
 * The page route reads those, so the source is pinned to `LoaderOutput` over a
 * config whose page carries `DocsPageData`. `i18n: undefined` keeps `pageTree`
 * a single `Root` rather than a per-locale record, and the page locale is
 * `undefined` to match.
 *
 * `resolveHref` is loosened: its `parent` parameter is contravariant, so the
 * pinned form would reject every real loader output (whose parameter is that
 * app's own, narrower page type). No building block calls `resolveHref`, so
 * accepting any parent keeps consumer outputs assignable without a cast.
 */
export type DocsSource = Omit<
  LoaderOutput<{
    page: Page<undefined, DocsPageData>;
    meta: Meta;
    i18n: undefined;
  }>,
  "resolveHref"
> & {
  // oxlint-disable-next-line typescript/no-explicit-any -- deliberate; see the docstring.
  resolveHref: (href: string, parent?: any) => string;
};

/** What a page-body hook is told about the page it may render. */
export interface RenderBodyContext {
  /** The version being rendered; `undefined` under the single-version factory. */
  versionId: string | undefined;
  /** The page's slugs within its version. */
  slugs: string[];
  /** The href of another page of the same version, base path included. */
  hrefFor: (route: string) => string | undefined;
}

/**
 * Replaces a page's rendered Markdown body (`replace`) or adds after it
 * (`after`); `full` widens the page and drops its table of contents, and
 * `toc` adds the headings `after` renders to it. `undefined` leaves the page
 * as it is.
 */
export type RenderBody = (
  context: RenderBodyContext,
) => Promise<
  { replace?: ReactNode; after?: ReactNode; full?: boolean; toc?: TableOfContents } | undefined
>;
