import { ExternalLinkMark } from "@coder/docs-ui";
import { buttonVariants } from "fumadocs-ui/components/ui/button";
import type { ReactElement } from "react";

const LINK_CLASS = `${buttonVariants({ variant: "secondary", size: "sm" })} gap-2`;
const MARK_CLASS = "size-3.5 shrink-0 text-fd-muted-foreground";

/**
 * "Edit this page": the page's source file on GitHub, in a new tab. Beside
 * the other page actions and styled like them, with the mark every link that
 * leaves the docs carries.
 */
export function EditLink({ href }: { href: string }): ReactElement {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      Edit this page
      <span className="sr-only"> (opens in a new tab)</span>
      <ExternalLinkMark className={MARK_CLASS} />
    </a>
  );
}
