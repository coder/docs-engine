import { MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement } from "react";
import { ViewOptions } from "./view-options.js";

/**
 * How a host configures the page-actions row: `false` removes it, and
 * `viewOptions: false` keeps Copy Markdown while dropping the "Open in ..."
 * dropdown (the offline export, where links to internet assistants are
 * useless). Defaults to the whole row.
 */
export type PageActionsOption = false | { viewOptions?: boolean };

/**
 * The row of page actions under the page description: fumadocs' Copy Markdown
 * button and our own "Open in ..." dropdown, both pointed at the page's
 * markdown twin.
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
 */
export function PageActions({
  markdownUrl,
  options = {},
  className,
}: {
  markdownUrl: string;
  options?: PageActionsOption;
  /** Placement classes from the row that holds the actions (`PageHeader`). */
  className?: string;
}): ReactElement | null {
  if (options === false) return null;
  return (
    <div className={["flex flex-row items-center gap-2", className].filter(Boolean).join(" ")}>
      <MarkdownCopyButton
        markdownUrl={markdownUrl}
        className="border-0 bg-transparent text-fd-muted-foreground"
      />
      {options.viewOptions === false ? undefined : <ViewOptions markdownUrl={markdownUrl} />}
    </div>
  );
}
