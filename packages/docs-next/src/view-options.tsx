"use client";

import { buttonVariants } from "fumadocs-ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import { type ReactElement, useEffect, useState } from "react";
import { pageUrlFrom, viewOptionLinks } from "./view-option-links.js";

const TRIGGER_CLASS = `${buttonVariants({ variant: "secondary", size: "sm" })} gap-2 data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground`;

const ITEM_CLASS =
  "text-sm p-2 rounded-lg inline-flex items-center gap-2 hover:text-fd-accent-foreground hover:bg-fd-accent";

// Two glyphs, drawn inline so this package adds no icon dependency: the
// trigger's chevron, which says the button opens a list, and the external-link
// mark on every item that leaves the docs. Both are decorative; the text
// beside them carries the meaning, so they are hidden from assistive tech.
function ChevronDownIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 text-fd-muted-foreground"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ExternalLinkIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="ms-auto size-3.5 text-fd-muted-foreground"
    >
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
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
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverContent className="flex flex-col">
        {links.map((link) => (
          <a
            key={link.href}
            href={link.href}
            rel="noreferrer noopener"
            target="_blank"
            className={ITEM_CLASS}
          >
            {link.title}
            {link.external ? <ExternalLinkIcon /> : null}
          </a>
        ))}
      </PopoverContent>
    </Popover>
  );
}
