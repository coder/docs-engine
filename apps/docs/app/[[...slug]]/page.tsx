import { createVersionedDocs } from "@coder/docs-next";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";

const { Page, generateStaticParams, generateMetadata } = createVersionedDocs({
  versions,
  source: sourceFor,
});

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); static mode prerenders every version, so this is false.
export const dynamicParams = false;
