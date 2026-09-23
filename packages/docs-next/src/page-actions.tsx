import { MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement } from "react";
import { EditLink } from "./edit-link.js";
import { ViewOptions } from "./view-options.js";

/**
 * How a host configures the page-actions row: `false` removes it, and
 * `viewOptions: false` keeps Copy Markdown while dropping the "Open in ..."
 * dropdown (the offline export, where links to internet assistants are
 * useless), and `editLink: false` drops the "Edit this page" link for the same
 * reason. Defaults to the whole row.
 */
export type PageActionsOption = false | { viewOptions?: boolean; editLink?: boolean };

/**
 * The row of page actions under the page description: fumadocs' Copy Markdown
 * button and our own "Open in ..." dropdown, both pointed at the page's
 * markdown twin, then the "Edit this page" link to the page's source.
 *
 * `markdownUrl` is root-relative and carries the site's base path.
 * `MarkdownCopyButton` fetches it and the dropdown links to it as an anchor
 * href, so the browser resolves it against the page's own origin and no
 * hostname is ever baked into the build.
 *
 * The dropdown is ours rather than fumadocs' `ViewOptionsPopover` because its
 * assistant prompts name the page's Markdown twin rather than the HTML page,
 * and it marks only the items that leave the docs (refer to
 * `view-option-links.ts`).
 *
 * `githubUrl` is the page's source link, omitted when there is none: the sync
 * records it only when it is given a source-link resolver, so a corpus synced
 * without one renders the row with the "Open in GitHub" item and the edit link
 * left out.
 */
export function PageActions({
  markdownUrl,
  githubUrl,
  options = {},
  className,
}: {
  markdownUrl: string;
  githubUrl?: string;
  options?: PageActionsOption;
  /** Placement classes from the row that holds the actions (`PageHeader`). */
  className?: string;
}): ReactElement | null {
  if (options === false) return null;
  return (
    <div className={["flex flex-row items-center gap-2", className].filter(Boolean).join(" ")}>
      <MarkdownCopyButton markdownUrl={markdownUrl} />
      {options.viewOptions === false ? undefined : (
        <ViewOptions markdownUrl={markdownUrl} githubUrl={githubUrl} />
      )}
      {githubUrl && options.editLink !== false ? <EditLink href={githubUrl} /> : undefined}
    </div>
  );
}
