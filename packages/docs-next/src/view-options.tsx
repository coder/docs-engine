"use client";

import { DropdownCaret, ExternalLinkMark } from "@coder/docs-ui";
import { buttonVariants } from "fumadocs-ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import { type ReactElement, useEffect, useState } from "react";
import { type ViewOptionLink, pageUrlFrom, viewOptionLinks } from "./view-option-links.js";

const TRIGGER_CLASS = `${buttonVariants({ variant: "secondary", size: "sm" })} gap-2 data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground`;

const ITEM_CLASS =
  "text-sm p-2 rounded-lg inline-flex items-center gap-2 hover:text-fd-accent-foreground hover:bg-fd-accent";

// Both glyphs come from the shared icon vocabulary in @coder/docs-ui rather
// than being drawn here, so the dropdown's "leaves the docs" mark is the same
// glyph prose links already use and its caret matches the version switcher's.
//
// `shrink-0` because each glyph is the last item in a flex row: without it, a
// label long enough to wrap takes the glyph's width with it and the mark
// renders squashed inside its own box rather than simply moving.
const CARET_CLASS = "size-3.5 shrink-0 text-fd-muted-foreground";
const MARK_CLASS = "ms-auto size-3.5 shrink-0 text-fd-muted-foreground";

/**
 * One row of the dropdown: the label, plus the external-link mark when
 * following it leaves the docs.
 *
 * Exported as a test seam. The popover's contents render inside a Radix
 * portal, which emits nothing until it has mounted in a browser, so no test
 * that renders `ViewOptions` can see this markup.
 */
export function ViewOptionItem({ link }: { link: ViewOptionLink }): ReactElement {
  return (
    <a href={link.href} rel="noreferrer noopener" target="_blank" className={ITEM_CLASS}>
      {link.title}
      {link.external ? <ExternalLinkMark aria-hidden className={MARK_CLASS} /> : null}
    </a>
  );
}

/**
 * The page's "Open in ..." dropdown: the markdown twin, the assistants, and
 * the page's source on GitHub when it has one.
 *
 * The page URL each prompt names comes from `window.location` in the browser,
 * never from the router: Next's pathname omits the site's configured
 * `basePath`, so a router-derived URL would send every assistant to a path
 * outside the deployment (`/admin/users/` rather than
 * `/beta-docs/admin/users/`), which resolves to nothing. Reading it in an
 * effect also keeps the server render free of anything origin-dependent; the
 * popover's contents mount only once it is opened, by which time the URL is
 * known.
 */
export function ViewOptions({
  markdownUrl,
  githubUrl,
}: {
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
  /** The page's source file on GitHub; the item is omitted without one. */
  githubUrl?: string;
}): ReactElement {
  const [pageUrl, setPageUrl] = useState<string>();
  useEffect(() => {
    setPageUrl(pageUrlFrom(window.location.href));
  }, []);
  const links = pageUrl ? viewOptionLinks({ pageUrl, markdownUrl, githubUrl }) : [];

  return (
    <Popover>
      <PopoverTrigger className={TRIGGER_CLASS} aria-label="Open this page elsewhere">
        Open
        <DropdownCaret aria-hidden className={CARET_CLASS} />
      </PopoverTrigger>
      <PopoverContent className="flex flex-col">
        {links.map((link) => (
          <ViewOptionItem key={link.href} link={link} />
        ))}
      </PopoverContent>
    </Popover>
  );
}
