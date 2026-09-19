import { createVersionedDocs } from "@coder/docs-next";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";
import { normalizeBasePath } from "../../scripts/single-version.mjs";
import { siteUrlForEnv } from "../../scripts/site-url.mjs";

// The social-card image comes from coder.com's generator rather than this
// static export; the site URL is the public origin plus base path the pages
// are served under, which nothing else in a static build can know. A Vercel
// preview serves the same export at its own deployment URL, so it names that
// instead. A build with no endpoint (a local run, the offline export) emits no
// card tags at all.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const imageEndpoint = process.env.DOCS_OG_IMAGE_ENDPOINT;
const openGraph = imageEndpoint
  ? { imageEndpoint, siteUrl: siteUrlForEnv(process.env, basePath) }
  : undefined;

const { Page, generateStaticParams, generateMetadata } = createVersionedDocs({
  versions,
  source: sourceFor,
  // Root-relative image URLs get the same base path Next applies to routes.
  assetBasePath: basePath,
  openGraph,
});

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); static mode prerenders every version, so this is false.
export const dynamicParams = false;
