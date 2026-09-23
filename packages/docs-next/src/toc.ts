import type { TableOfContents } from "fumadocs-core/toc";

/**
 * The deepest heading level the "On this page" list shows unless a page's
 * frontmatter raises it: h2 and h3. Fumadocs collects every heading the body
 * has (h2 through h6), and a long reference page's h4s and h5s turn the list
 * into a second copy of the page.
 */
export const DEFAULT_TOC_DEPTH = 3;

export interface PageTocOptions {
  /**
   * The deepest heading level to keep, as the heading's own level (`3` keeps
   * h2 and h3). `undefined` means `DEFAULT_TOC_DEPTH`; a page's `toc_depth`
   * frontmatter is passed here as-is. Must be an integer of at least 2; the
   * schema (`coderPageSchema`) already holds the frontmatter to 2 through 6.
   */
  maxDepth?: number;
}

/**
 * The entries of `toc` at or above `maxDepth`, in their original order. Both
 * page factories apply this before handing the table of contents to
 * `DocsPage`, so the desktop list and the mobile popover, which share that
 * prop, agree. The filter runs at render time rather than in the remark
 * pipeline: every heading keeps its id, so a deep link to an h4 still lands,
 * and the Markdown twins and `llms.txt`, which never see the TOC, are
 * untouched.
 *
 * Fumadocs draws the highlight as one path through every rendered entry's
 * box, so an entry has to leave the data like this; hiding a rendered entry
 * with CSS draws a second line beside the list (the stitch-parity e2e pins
 * that).
 */
export function pageToc(
  toc: TableOfContents,
  { maxDepth = DEFAULT_TOC_DEPTH }: PageTocOptions = {},
): TableOfContents {
  // A NaN, a fraction, or a 1 would compare false against every depth and
  // empty the list without a word; fail loudly instead.
  if (!Number.isInteger(maxDepth) || maxDepth < 2) {
    throw new RangeError(
      `pageToc: maxDepth must be an integer of at least 2, got ${String(maxDepth)}`,
    );
  }
  return toc.filter((item) => item.depth <= maxDepth);
}
