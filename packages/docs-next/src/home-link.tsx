import { ExternalLinkMark } from "@coder/docs-ui";
import type { ReactElement } from "react";

/**
 * The visible label for the link back to the main site: the host of `href`,
 * so `https://coder.com/` reads "coder.com". Fumadocs' header mark links to
 * the docs home and stays that way; this is the one link on the page that
 * leaves for the site the docs belong to, so the label names that site rather
 * than repeating "Coder". A value the URL parser rejects (a bare path, say)
 * falls back to the value itself, since a wrong label is better than no link.
 */
export function homeLinkLabel(href: string): string {
  try {
    return new URL(href).host;
  } catch {
    return href;
  }
}

/**
 * The link from the docs back to the main site, rendered in the sidebar
 * footer beside the copyright notice, which puts it in both the desktop
 * sidebar and the mobile drawer (fumadocs renders the `footer` slot in each).
 *
 * A plain anchor rather than a fumadocs `links` item: fumadocs' link items
 * open every external URL in a new tab, and an `icon` item carries no label
 * in the sidebar, while going back to the main site is ordinary navigation
 * that should replace the docs in this tab. The `rel` matches what fumadocs
 * sets on its own external links. The mark says the link leaves the docs; the
 * visually hidden text says where to, so the accessible name reads
 * "coder.com (opens the main site)" with the visible label kept verbatim
 * inside it.
 */
export function HomeLink({ href, className }: { href: string; className?: string }): ReactElement {
  return (
    <a
      href={href}
      rel="noreferrer noopener"
      data-home-link=""
      className={`inline-flex items-center gap-1 self-start hover:text-fd-accent-foreground ${className ?? ""}`.trim()}
    >
      {homeLinkLabel(href)}
      <span className="sr-only"> (opens the main site)</span>
      <ExternalLinkMark className="size-3.5 shrink-0" />
    </a>
  );
}
