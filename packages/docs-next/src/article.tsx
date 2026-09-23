import { StateBadgeLinks, TitleText } from "@coder/docs-ui";
import { DocsBody, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement, ReactNode } from "react";
import { InlineToc } from "./inline-toc.js";
import type { PageActionsOption } from "./page-actions.js";
import { PageHeader } from "./page-header.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";
import { pageToc } from "./toc.js";
import type { DocsPageData } from "./types.js";

/** Class `brand.css` styles the previous/next footer by; Fumadocs gives it no hook. */
export const PAGE_FOOTER_CLASS = "coder-page-footer";

/**
 * The page as both route factories render it: Fumadocs' `DocsPage` around the
 * title, the header row (description and actions), the small-screen table of
 * contents, and the body. One component so the two factories cannot drift in
 * how a page is laid out.
 *
 * Fumadocs' own small-screen TOC, a sticky popover under the nav, is turned
 * off here; `InlineToc` takes its place under the title (its docstring has the
 * reasoning). The sidebar TOC on wide screens is untouched. Both lists read
 * one table of contents, filtered once by `pageToc` to the page's `toc_depth`.
 *
 * A page with manifest states (`["premium"]`, ...) shows them as pills right
 * under the title, each linking to the page that explains the term within the
 * version being read: `versionBase` is the version's URL prefix and `hasRoute`
 * says whether that version holds the target page (refer to `StateBadgeLinks`).
 */
export function DocsArticle({
  page,
  markdownUrl,
  pageActions,
  versionBase,
  hasRoute,
  children,
}: {
  page: Pick<
    DocsPageData,
    "title" | "description" | "toc" | "toc_depth" | "full" | "source_url" | "state"
  >;
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
  pageActions?: PageActionsOption;
  /** The version's URL prefix, as the loader's `baseUrl` has it (`""`, `"/"`, or `/@2.36`). */
  versionBase?: string;
  /** Whether the version holds a page at this unprefixed route. */
  hasRoute?: (route: string) => boolean;
  /** The rendered MDX body. */
  children: ReactNode;
}): ReactElement {
  const toc = pageToc(page.toc, { maxDepth: page.toc_depth });
  return (
    <DocsPage
      toc={toc}
      full={page.full}
      tableOfContent={tableOfContent}
      tableOfContentPopover={{ enabled: false }}
      footer={{ className: PAGE_FOOTER_CLASS }}
      slots={docsPageSlots}
      tabIndex={-1}
    >
      <DocsTitle>
        <TitleText title={page.title} />
      </DocsTitle>
      {page.state && page.state.length > 0 ? (
        <StateBadgeLinks states={page.state} versionBase={versionBase} hasRoute={hasRoute} />
      ) : null}
      <PageHeader
        description={page.description}
        markdownUrl={markdownUrl}
        githubUrl={page.source_url}
        options={pageActions}
      />
      <InlineToc items={toc} />
      <DocsBody>{children}</DocsBody>
    </DocsPage>
  );
}
