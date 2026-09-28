import type { DocsPageProps } from "fumadocs-ui/layouts/docs/page";
import { TOCPopover, TOCProvider } from "fumadocs-ui/layouts/docs/page/slots/toc";
import { PageFooter } from "./page-footer.js";
import { TableOfContents } from "./table-of-contents.js";

/**
 * The docs page's table-of-contents settings, shared by both page factories.
 *
 * `single` reaches the one Fumadocs list still in use, the mobile popover
 * (below the `xl` breakpoint), and limits its highlight to one entry: Fumadocs'
 * default marks every heading in the viewport at once. The desktop list is
 * `TableOfContents`, which picks its one entry itself; refer to its docstring
 * for why Fumadocs' `single` is not enough there.
 */
export const tableOfContent = { single: true } satisfies DocsPageProps["tableOfContent"];

/**
 * The docs page's slots: Fumadocs' own TOC provider and mobile popover around
 * the desktop `TableOfContents`, and the previous and next cards in a
 * `<footer>`. Slot components are client references, so a server component
 * can hand this object to `DocsPage`.
 */
export const docsPageSlots = {
  toc: { provider: TOCProvider, main: TableOfContents, popover: TOCPopover },
  footer: PageFooter,
} satisfies DocsPageProps["slots"];
