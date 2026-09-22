import { NotFoundPage } from "@coder/docs-ui";
import { DocsPage } from "fumadocs-ui/layouts/docs/page";

/**
 * The not-found page framed like every other docs page: fumadocs' `DocsPage`
 * container (the same one `createDocsPage` and `createVersionedDocs` render
 * into, which handles the mobile nav offset and the page width) with none of
 * a page's furniture, no breadcrumb, table of contents, or footer, around the
 * shared `NotFoundPage` body from `@coder/docs-ui`. Each app's
 * `app/not-found.tsx` renders this inside its docs shell.
 */
export function NotFoundDocsPage({ homeHref, imageSrc }: { homeHref: string; imageSrc: string }) {
  return (
    <DocsPage
      breadcrumb={{ enabled: false }}
      footer={{ enabled: false }}
      tableOfContent={{ enabled: false }}
      tableOfContentPopover={{ enabled: false }}
    >
      <NotFoundPage homeHref={homeHref} imageSrc={imageSrc} />
    </DocsPage>
  );
}
