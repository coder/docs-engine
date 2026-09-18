import { createVersionedDocs } from "@coder/docs-next";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";
import { normalizeBasePath } from "../../scripts/single-version.mjs";

// The social-card image comes from coder.com's generator rather than this
// static export; DOCS_SITE_URL is the public origin plus base path the pages
// are served under, which nothing else in a static build can know. A build
// with no endpoint (a preview, a local run) emits no card tags at all.
const imageEndpoint = process.env.DOCS_OG_IMAGE_ENDPOINT;
const openGraph = imageEndpoint ? { imageEndpoint, siteUrl: process.env.DOCS_SITE_URL } : undefined;

const { Page, generateStaticParams, generateMetadata } = createVersionedDocs({
  versions,
  source: sourceFor,
  // Root-relative image URLs get the same base path Next applies to routes.
  assetBasePath: normalizeBasePath(process.env.DOCS_BASE_PATH),
  openGraph,
});

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); static mode prerenders every version, so this is false.
export const dynamicParams = false;
