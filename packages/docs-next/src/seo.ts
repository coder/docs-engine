/**
 * The search-engine metadata a versioned docs page carries: the canonical link
 * and, off the mainline, the robots directive. Pure string work over one
 * resolved slug.
 *
 * Every version serves the same page at the same slug, so a crawler that
 * finds `/v2.36/admin/users` and `/@main/admin/users` sees copies of
 * `/admin/users`. The canonical names the mainline, unprefixed URL for every
 * version, `main` included; the classic docs site follows the same rule
 * ("canonicalize to mainline"). Non-root versions add `noindex, follow`, so
 * only the mainline enters the index and the links on every copy are still
 * crawled. `og:url` is not touched here: a shared page names its own URL.
 *
 * Both need the site URL, the public origin plus base path, which a static
 * export cannot learn any other way. Without one the page emits neither, and
 * a build that is not the public site (the offline export) carries no
 * directive pointing readers at a site they may not reach.
 */
import type { Metadata } from "next";
import type { ResolvedSlug } from "./version-routing.js";

/** The fields `seoMetadata` fills. */
export type SeoMetadata = Pick<Metadata, "alternates" | "robots">;

/**
 * The absolute mainline URL for a page slug: `siteUrl` and the slug with no
 * version prefix and no trailing slash, the form the public site serves while
 * it redirects the slash form to it. The home page (an empty slug) is
 * `siteUrl` itself. A `siteUrl` with a trailing slash of its own is tolerated.
 * Only the public site sets a site URL, so the offline export never emits one.
 */
export function canonicalUrl(siteUrl: string, slug: readonly string[]): string {
  const base = siteUrl.endsWith("/") ? siteUrl.slice(0, -1) : siteUrl;
  return slug.length === 0 ? base : `${base}/${slug.join("/")}`;
}

/**
 * The `alternates.canonical` and `robots` fields of a page's Next `Metadata`.
 *
 * `resolved` is the catch-all slug as `resolveSlug` read it: the version the
 * page renders under and the page slug within it. `siteUrl` is the public
 * origin plus base path, no trailing slash (`https://coder.com/beta-docs`).
 *
 * Returns `{}` when `siteUrl` is absent, so the page emits no canonical and no
 * robots directive, and when `resolved` is absent, since a slug that matches
 * no version has no mainline twin to point at.
 */
export function seoMetadata(
  siteUrl: string | undefined,
  resolved: ResolvedSlug | undefined,
): SeoMetadata {
  if (!siteUrl || !resolved) return {};
  const metadata: SeoMetadata = {
    alternates: { canonical: canonicalUrl(siteUrl, resolved.slug) },
  };
  if (!resolved.version.latest) {
    metadata.robots = { index: false, follow: true };
  }
  return metadata;
}

/**
 * `metadata` with `seo` folded in. `alternates` is merged rather than
 * replaced, so the markdown twin a page already lists under
 * `alternates.types` survives beside the canonical.
 */
export function withSeoMetadata(metadata: Metadata, seo: SeoMetadata): Metadata {
  const merged: Metadata = { ...metadata };
  if (seo.alternates) merged.alternates = { ...metadata.alternates, ...seo.alternates };
  if (seo.robots !== undefined) merged.robots = seo.robots;
  return merged;
}
