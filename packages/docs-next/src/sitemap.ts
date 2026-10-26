// The root version's pages at their canonical URLs; every other version is noindex.
import type { DocVersion } from "@coder/docs-config";
import { pagesInUrlOrder } from "./page-order.js";
import { canonicalUrl } from "./seo.js";
import type { DocsSource } from "./types.js";

export const SITEMAP_CONTENT_TYPE = "application/xml; charset=utf-8";

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const escapeXml = (value: string): string => value.replace(/[&<>"']/g, (c) => XML_ESCAPES[c] ?? c);

/** The sitemap protocol's cap per file; a larger one is rejected by search engines, not truncated. */
const MAX_SITEMAP_URLS = 50_000;

/** A W3C datetime to the second, with a `Z` or `±hh:mm` offset. */
const W3C_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface SitemapEntry {
  loc: string;
  /** When the page's content last changed; omitted when unknown, never guessed. */
  lastmod?: string;
}

/** A sitemap listing `entries` in the order given; throws past the protocol's per-file cap. */
export function renderSitemap(entries: readonly SitemapEntry[]): string {
  if (entries.length > MAX_SITEMAP_URLS) {
    throw new Error(
      `a sitemap holds at most ${MAX_SITEMAP_URLS.toLocaleString("en-US")} URLs, got ${entries.length}`,
    );
  }
  const body = entries
    .map(({ loc, lastmod }) => {
      if (lastmod === undefined) return `  <url><loc>${escapeXml(loc)}</loc></url>\n`;
      if (!W3C_DATETIME.test(lastmod) || Number.isNaN(Date.parse(lastmod))) {
        throw new Error(`sitemap lastmod for ${loc} is not a W3C datetime: ${lastmod}`);
      }
      return `  <url><loc>${escapeXml(loc)}</loc><lastmod>${lastmod}</lastmod></url>\n`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}</urlset>\n`;
}

/** The `sitemap.xml` route; empty but well-formed without a root version or a site URL. */
export function createSitemapRoute(options: {
  versions: DocVersion[];
  source: (versionId: string) => DocsSource | undefined;
  /** The public origin plus base path, as `seoMetadata` takes it. */
  siteUrl: string | undefined;
  /** A page's `<lastmod>`, or undefined to leave it out. */
  lastModified?: (versionId: string, slugs: string[]) => string | undefined;
}): { GET: () => Promise<Response> } {
  return {
    GET: async () => {
      const { siteUrl, lastModified } = options;
      const latest = options.versions.find((version) => version.latest);
      const source = latest ? options.source(latest.id) : undefined;
      const entries: SitemapEntry[] =
        latest && siteUrl && source
          ? pagesInUrlOrder(source).map((page) => {
              const loc = canonicalUrl(siteUrl, page.slugs);
              const lastmod = lastModified?.(latest.id, page.slugs);
              return lastmod === undefined ? { loc } : { loc, lastmod };
            })
          : [];
      return new Response(renderSitemap(entries), {
        headers: { "content-type": SITEMAP_CONTENT_TYPE, "x-content-type-options": "nosniff" },
      });
    },
  };
}

/** A `createSitemapRoute` `lastModified` over the sync's `{ versionId: { route: date } }` record. */
export function lastModifiedFrom(
  record: Readonly<Record<string, Readonly<Record<string, string>>>>,
): (versionId: string, slugs: string[]) => string | undefined {
  return (versionId, slugs) => {
    const dates = Object.hasOwn(record, versionId) ? record[versionId] : undefined;
    const route = slugs.join("/");
    return dates && Object.hasOwn(dates, route) ? dates[route] : undefined;
  };
}
