import type { ReactElement } from "react";
import { CopyMarkdownButton } from "./copy-markdown-button.js";
import { ViewOptions } from "./view-options.js";

/**
 * How a host configures the page-actions row: `false` removes it, and
 * `viewOptions: false` keeps Copy Markdown while dropping the "Open in ..."
 * dropdown (the offline export, where links to internet assistants are
 * useless). Defaults to the whole row.
 */
export type PageActionsOption = false | { viewOptions?: boolean };

/**
 * The row of page actions under the page description: our own Copy Markdown
 * button and "Open in ..." dropdown, both pointed at the page's markdown twin.
 *
 * `markdownUrl` is root-relative and carries the site's base path.
 * `CopyMarkdownButton` fetches it and the dropdown links to it as an anchor
 * href, so the browser resolves it against the page's own origin and no
 * hostname is ever baked into the build.
 *
 * The copy button is ours rather than fumadocs' `MarkdownCopyButton` because
 * that one prefixes the bundler's `import.meta.env.BASE_URL`, which doubles a
 * URL that already carries the base path.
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
      <CopyMarkdownButton markdownUrl={markdownUrl} />
      {options.viewOptions === false ? undefined : <ViewOptions markdownUrl={markdownUrl} />}
    </div>
  );
}
