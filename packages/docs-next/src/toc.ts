import type { TableOfContents } from "fumadocs-core/toc";

/**
 * Headings kept out of the "On this page" list. A trailing "Next steps" /
 * "Next up" section duplicates the prev/next footer navigation, so its entry
 * would only pad the list. The heading itself still renders in the page body.
 */
export const HIDDEN_TOC_URLS: readonly string[] = ["#next-steps", "#next-up"];

/**
 * The table of contents the page hands Fumadocs, with the hidden headings
 * removed from the data rather than hidden with CSS. Fumadocs draws the TOC
 * highlight as one SVG path through every rendered item's measured box, so an
 * entry that is in the list but `display: none` measures as a zero-height box
 * at the top of the list and the path doubles back through the whole list,
 * drawing a second vertical line beside every entry it passes.
 */
export function pageToc(
  toc: TableOfContents,
  hidden: readonly string[] = HIDDEN_TOC_URLS,
): TableOfContents {
  return toc.filter((item) => !hidden.includes(item.url));
}
