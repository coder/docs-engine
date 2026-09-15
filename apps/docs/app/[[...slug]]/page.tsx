import { createVersionedDocs } from "@coder/docs-next";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";
import { normalizeBasePath } from "../../scripts/single-version.mjs";

const { Page, generateStaticParams, generateMetadata } = createVersionedDocs({
  versions,
  source: sourceFor,
  // Root-relative image URLs get the same base path Next applies to routes.
  assetBasePath: normalizeBasePath(process.env.DOCS_BASE_PATH),
});

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); static mode prerenders every version, so this is false.
export const dynamicParams = false;
