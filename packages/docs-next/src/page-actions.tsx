import { MarkdownCopyButton, ViewOptionsPopover } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement } from "react";

/**
 * How a host configures the page-actions row: `false` removes it, and
 * `viewOptions: false` keeps Copy Markdown while dropping the "Open in ..."
 * dropdown (the offline export, where links to internet assistants are
 * useless). Defaults to the whole row.
 */
export type PageActionsOption = false | { viewOptions?: boolean };

/**
 * The row of page actions under the page description: fumadocs' Copy Markdown
 * button and its Open dropdown, both pointed at the page's markdown twin.
 *
 * `markdownUrl` is root-relative and carries the site's base path.
 * `MarkdownCopyButton` fetches it and `ViewOptionsPopover` links to it as an
 * anchor href, so the browser resolves it against the page's own origin and no
 * hostname is ever baked into the build. The popover's "Open in <assistant>"
 * links do not use `markdownUrl` at all: fumadocs builds those from the
 * current pathname plus `window.location.origin`, already absolute.
 *
 * `githubUrl` is the page's source link, omitted when there is none: the sync
 * injects no per-page source path into a page's frontmatter today, so the
 * public site and the offline export pass none and the popover leaves the
 * "Open in GitHub" item out.
 */
export function PageActions({
  markdownUrl,
  githubUrl,
  options = {},
}: {
  markdownUrl: string;
  githubUrl?: string;
  options?: PageActionsOption;
}): ReactElement | null {
  if (options === false) return null;
  return (
    <div className="flex flex-row items-center gap-2 border-b pb-4">
      <MarkdownCopyButton markdownUrl={markdownUrl} />
      {options.viewOptions === false ? undefined : (
        <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={githubUrl} />
      )}
    </div>
  );
}
