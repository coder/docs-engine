import { latestSource, sourceFor, versionHasSlug } from "@/lib/sources";
import { versions } from "@/lib/versions";
import {
  API_REFERENCE_DIR,
  CODE_SERVER_PRODUCT,
  CODER_PRODUCT,
  analyticsEnabled,
  isApiReferenceSlug,
  stripCodeTitle,
} from "@coder/docs-config";
import {
  DocsShell,
  resolveSlug,
  rootProductOf,
  sourceHasProduct,
  versionHref,
  versionSwitcherOptions,
} from "@coder/docs-next";
import { collapseFoldersUnder } from "@coder/docs-next/openapi";
import { BetaBanner, CookiePreferencesButton, RuntimeVersionSwitcher } from "@coder/docs-ui";
import type { ReactNode } from "react";
import {
  normalizeBasePath,
  singleVersionFromEnv,
  versionAssetPrefix,
} from "../scripts/single-version.mjs";

// The static search index is emitted at api/search and, off the root, placed
// under this version's prefix by scripts/archive-layout.mjs so the router
// serves it from this version's archive prefix; the client fetches that path.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const searchFrom = `${(single && versionAssetPrefix(single, basePath)) ?? basePath}/api/search`;

// The link back to the main site in the sidebar footer. Only the public
// site's builds set DOCS_HOME_URL (the publisher's workflow, beside
// DOCS_SITE_URL); a preview or a local build leaves it unset and renders no
// link, since it has no public site to send a reader to.
const homeUrl = process.env.DOCS_HOME_URL || undefined;
const analytics = analyticsEnabled(process.env);

// Search results name their product only when this build's index holds a second one.
const productLabels = versions.some((version) => {
  const versionSource = sourceFor(version.id);
  return versionSource !== undefined && sourceHasProduct(versionSource, CODE_SERVER_PRODUCT);
});

/**
 * The docs shell for a versioned URL: the sidebar tree follows the version the
 * slug resolves to, the switcher in the sidebar banner keeps the reader on the
 * same page across a switch when the target version has it, and the beta
 * banner names the page. Rendered by the catch-all layout for every page and
 * by the not-found page, which sits outside that layout (Next renders
 * `app/not-found.tsx` inside the root layout alone) and so builds its own.
 *
 * Each switcher option's href is resolved here on the server from the sync's
 * slug manifest (.generated/slug-manifest.json, via versionHasSlug), so the
 * client payload carries only the finished options rather than every
 * version's slug list.
 */
export function VersionedShell({ slug, children }: { slug?: string[]; children: ReactNode }) {
  const resolved = resolveSlug(versions, slug);
  const source = (resolved && sourceFor(resolved.version.id)) ?? latestSource;
  const currentVersionId =
    resolved?.version.id ?? versions.find((version) => version.latest)?.id ?? "";
  const options = versionSwitcherOptions(
    versions,
    currentVersionId,
    resolved?.slug ?? [],
    (version, pageSlug) => versionHasSlug(version.id, pageSlug),
    basePath,
  );
  // The banner is fed by the router's /versions.json at runtime; the build
  // contributes only the version and page it is rendering. `root` is the
  // version marked latest, which in a single-version build is DOCS_VERSION_ROOT.
  const bannerVersion = resolved
    ? {
        id: resolved.version.id,
        channel: resolved.version.channel,
        root: resolved.version.latest === true,
      }
    : null;
  // The page title the banner's link names. `source` falls back to
  // latestSource when the slug resolves to nothing, so the lookup is gated on
  // `resolved` rather than asking the wrong version for the slug; a layout
  // rendered above a 404, or a page with no title, gives null and the link
  // names the version alone.
  const rawBannerTitle = (resolved && source.getPage(resolved.slug)?.data.title) || null;
  const bannerTitle = rawBannerTitle !== null ? stripCodeTitle(rawBannerTitle) : null;
  // Both the switcher and the banner read the router's /versions.json at
  // runtime: a per-version build knows only itself, so its build-time options
  // are one entry, and the document supplies the rest once it answers (the
  // two share one fetch). Where there is no router, a preview or a raw
  // deployment URL, the fetch fails and the build-time options stand.
  const versionsUrl = `${basePath}/versions.json`;
  // Operation pages are listed in the sidebar only while reading the API reference.
  const inApiReference = resolved !== undefined && isApiReferenceSlug(resolved.slug);
  const apiReference = resolved
    ? versionHref(resolved.version, API_REFERENCE_DIR.split("/"))
    : `/${API_REFERENCE_DIR}`;
  const tree = inApiReference
    ? undefined
    : collapseFoldersUnder(source.pageTree, `${apiReference}/`);
  // A product other than Coder is not versioned with Coder, so its pages carry
  // neither the version switcher nor the beta banner.
  const page = resolved && source.getPage(resolved.slug);
  const ownProduct = page ? rootProductOf(source.pageTree, page.url) !== undefined : false;
  return (
    <DocsShell
      source={source}
      tree={tree}
      primaryProduct={CODER_PRODUCT}
      sidebarBanner={
        ownProduct ? undefined : (
          <RuntimeVersionSwitcher
            options={options}
            versionsUrl={versionsUrl}
            currentVersionId={currentVersionId}
            slug={resolved?.slug ?? []}
            basePath={basePath}
          />
        )
      }
      topBanner={
        ownProduct ? undefined : (
          <BetaBanner
            versionsUrl={versionsUrl}
            version={bannerVersion}
            title={bannerTitle}
            slug={resolved?.slug ?? []}
          />
        )
      }
      homeUrl={homeUrl}
      sidebarFooter={analytics ? <CookiePreferencesButton /> : undefined}
      providerOptions={{
        search: {
          from: searchFrom,
          hybrid: process.env.DOCS_SEMANTIC_SEARCH === "1",
          productLabels,
        },
      }}
    >
      {children}
    </DocsShell>
  );
}
