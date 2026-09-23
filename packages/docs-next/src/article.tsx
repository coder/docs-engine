import { DocsBody, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement, ReactNode } from "react";
import { InlineToc } from "./inline-toc.js";
import type { PageActionsOption } from "./page-actions.js";
import { PageHeader } from "./page-header.js";
import { docsPageSlots, tableOfContent } from "./toc-options.js";
import { pageToc } from "./toc.js";
import type { DocsPageData } from "./types.js";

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
 */
export function DocsArticle({
  page,
  markdownUrl,
  pageActions,
  children,
}: {
  page: Pick<DocsPageData, "title" | "description" | "toc" | "toc_depth" | "full" | "source_url">;
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
  pageActions?: PageActionsOption;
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
      slots={docsPageSlots}
    >
      <DocsTitle>{page.title}</DocsTitle>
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
