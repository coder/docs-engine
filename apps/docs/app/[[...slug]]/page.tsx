import { createDocsPage } from "@coder/docs-next";
import { source } from "@/lib/source";

const { Page, generateStaticParams, generateMetadata } = createDocsPage(source);

export default Page;
export { generateStaticParams, generateMetadata };
// Route-segment config must be statically analyzable (a re-exported binding is
// not); createDocsPage always returns false here, pinned by the engine's tests.
export const dynamicParams = false;
