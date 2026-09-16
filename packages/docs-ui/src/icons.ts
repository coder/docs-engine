/**
 * The docs' icon vocabulary: the glyphs that make a recurring statement about
 * a link or a control, named once here so the same statement always looks the
 * same.
 *
 * Both are re-exported from `@phosphor-icons/react/ssr` — the context-free
 * entry point, which renders identically on the server and in a client
 * component and needs no `IconContext` provider — under names that say what
 * the glyph means rather than what it draws:
 *
 * - `ExternalLinkMark` marks a link that leaves the docs. The prose link
 *   component (`./mdx.tsx`) and the page's "Open in ..." dropdown
 *   (`@coder/docs-next`'s `ViewOptions`) both use it, so a reader never sees
 *   two different marks for the same statement on one page.
 * - `DropdownCaret` marks a control that opens a list. It is the one-direction
 *   member of the same caret family as the `CaretUpDown` the version switcher
 *   (`./version-switcher.tsx`) uses for its two-direction control.
 *
 * Every call site supplies its own sizing, placement, and color classes, and
 * passes `aria-hidden` because the text beside the glyph carries the meaning.
 */
export {
  ArrowSquareOut as ExternalLinkMark,
  CaretDown as DropdownCaret,
} from "@phosphor-icons/react/ssr";
