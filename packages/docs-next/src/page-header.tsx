import { DocsDescription } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement } from "react";
import { PageActions, type PageActionsOption } from "./page-actions.js";

/**
 * The row under the title: the page's description on the left and its
 * actions (Copy Markdown, Open) on the right, so the actions no longer take a
 * row of their own above the body. On a narrow viewport the row wraps and the
 * actions drop beneath the description.
 *
 * A page with no description still gets the row, with the actions kept to the
 * right edge; a host that turns the actions off (`pageActions: false`) gets the
 * description alone, styled as fumadocs styles it.
 */
export function PageHeader({
  description,
  markdownUrl,
  githubUrl,
  options = {},
}: {
  description?: string;
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
  /** The page's source file on GitHub; the item is omitted without one. */
  githubUrl?: string;
  options?: PageActionsOption;
}): ReactElement {
  if (options === false) return <DocsDescription>{description}</DocsDescription>;
  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b pb-4">
      <DocsDescription className="mb-0 min-w-0 flex-1 basis-64">{description}</DocsDescription>
      <PageActions
        markdownUrl={markdownUrl}
        githubUrl={githubUrl}
        options={options}
        className="ml-auto shrink-0"
      />
    </div>
  );
}
