import { DropdownCaret } from "@coder/docs-ui";
import type { TOCItemType } from "fumadocs-core/toc";
import type { ReactElement } from "react";
import { TOC_NAV_LABEL } from "./toc.js";

/**
 * The longest list that opens by default. A longer one collapses to its
 * "On this page" line so a long page's body is not pushed a screen down.
 */
export const INLINE_TOC_OPEN_LIMIT = 8;

/**
 * Left padding per heading level below the shallowest one in the list, so the
 * border every entry carries stays one straight line and only the text steps
 * in. Literal class names, so Tailwind finds them when it scans this module.
 */
const INDENT = ["ps-3", "ps-6", "ps-9", "ps-12", "ps-15"] as const;

/**
 * The table of contents for small screens: a plain, non-sticky list under the
 * page title, shown only below the breakpoint where Fumadocs' sidebar TOC
 * appears (`xl`) and labelled the same way, "On this page".
 *
 * It replaces Fumadocs' sticky popover, which pinned itself under the nav and
 * covered the text, and which showed the current heading's title instead of a
 * label, so a reader who had not scrolled yet was staring at an unexplained
 * line of text. A list under the title reads as what it is, scrolls away with
 * the title, and covers nothing.
 *
 * A native `<details>` so it works in the static export before any script
 * runs; open by default unless the list is long (refer to
 * `INLINE_TOC_OPEN_LIMIT`). Renders nothing for a page without headings.
 */
export function InlineToc({ items }: { items: TOCItemType[] }): ReactElement | null {
  if (items.length === 0) return null;
  const shallowest = Math.min(...items.map((item) => item.depth));
  return (
    // `-mt-4` undoes the article's gap to sit the list 2rem under the header
    // row (its own `mb-8`), and `mb-4` adds the same 2rem before the body.
    <details
      data-inline-toc=""
      open={items.length <= INLINE_TOC_OPEN_LIMIT}
      className="group not-prose -mt-4 mb-4 rounded-lg border bg-fd-card text-fd-card-foreground xl:hidden"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm text-fd-muted-foreground [&::-webkit-details-marker]:hidden">
        On this page
        <DropdownCaret className="size-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <nav aria-label={TOC_NAV_LABEL}>
        <ul className="flex flex-col px-4 pb-4 text-sm">
          {items.map((item) => (
            <li key={item.url}>
              <a
                href={item.url}
                className={`block border-s py-1.5 text-fd-muted-foreground hover:text-fd-accent-foreground ${
                  INDENT[Math.min(item.depth - shallowest, INDENT.length - 1)]
                }`}
              >
                {item.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}
