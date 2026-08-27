import type { LoaderOutput, Meta, Page, PageData } from "fumadocs-core/source";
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
}

/**
 * A framework-agnostic docs source: the object returned by Fumadocs'
 * `loader()`. The building blocks in this package accept this type, so the
 * consumer owns `source.config.ts` and the `fumadocs-mdx` wiring.
 *
 * `ReturnType<typeof loader>` resolves the page data to the bare `PageData`
 * (loader's input type parameter falls back to its `StaticSource` constraint,
 * whose `pageData` is the base `PageData`), which lacks `body`/`toc`/`full`.
 * The page route reads those, so the source is pinned to `LoaderOutput` over a
 * config whose page carries `DocsPageData`. `i18n: undefined` keeps `pageTree`
 * a single `Root` rather than a per-locale record.
 */
export type DocsSource = LoaderOutput<{
  page: Page<string | undefined, DocsPageData>;
  meta: Meta;
  i18n: undefined;
}>;
