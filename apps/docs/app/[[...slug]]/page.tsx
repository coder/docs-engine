import {
  createVersionedDocs,
  resolveSlug,
  rootProductOf,
  seoMetadata,
  withSeoMetadata,
} from "@coder/docs-next";
import { FeedbackRow } from "@coder/docs-ui";
import type { Metadata } from "next";
import { renderApiReference } from "@/lib/openapi";
import { feedbackPagePath, feedbackUrls } from "@/lib/feedback";
import { productMetadata } from "@/lib/products";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";
import { normalizeBasePath } from "../../scripts/single-version.mjs";
import { canonicalSiteUrlForEnv, siteUrlForEnv } from "../../scripts/site-url.mjs";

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

// The canonical link names the public site itself, not a preview's own URL:
// a preview is a copy of the public site, and its canonical should say so.
// Without DOCS_SITE_URL there is no canonical and no robots directive.
const canonicalSiteUrl = canonicalSiteUrlForEnv(process.env);

const feedback = feedbackUrls(process.env, basePath);

const {
  Page,
  generateStaticParams,
  generateMetadata: versionedMetadata,
} = createVersionedDocs({
  versions,
  source: sourceFor,
  // Root-relative image URLs get the same base path Next applies to routes.
  assetBasePath: basePath,
  openGraph,
  renderBody: renderApiReference,
  pageActions: feedback && { feedback: { versionsUrl: feedback.versionsUrl } },
  feedback:
    feedback &&
    (({ slug, version }) => (
      <FeedbackRow
        versionsUrl={feedback.versionsUrl}
        endpoint={feedback.endpoint}
        version={version.id}
        path={feedbackPagePath(slug)}
      />
    )),
});

// Every version serves the same page at the same slug, so the canonical is the
// mainline URL for that slug on every version, and every non-root version is
// `noindex, follow`. A slug with no page 404s inside `versionedMetadata`
// before either is added, so the not-found page carries no canonical.
async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>;
}): Promise<Metadata> {
  const metadata = await versionedMetadata(props);
  const resolved = resolveSlug(versions, (await props.params).slug);
  const source = resolved && sourceFor(resolved.version.id);
  const page = source && source.getPage(resolved.slug);
  const product = page && rootProductOf(source.pageTree, page.url);
  return withSeoMetadata(
    product && typeof product.name === "string"
      ? productMetadata(metadata, product.name)
      : metadata,
    seoMetadata(canonicalSiteUrl, resolved),
  );
}

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); static mode prerenders every version, so this is false.
export const dynamicParams = false;
