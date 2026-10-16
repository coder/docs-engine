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

/** A sitemap listing `urls` in the order given; throws past the protocol's per-file cap. */
export function renderSitemap(urls: readonly string[]): string {
  if (urls.length > MAX_SITEMAP_URLS) {
    throw new Error(
      `a sitemap holds at most ${MAX_SITEMAP_URLS.toLocaleString("en-US")} URLs, got ${urls.length}`,
    );
  }
  const entries = urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}</urlset>\n`;
}

/** The `sitemap.xml` route; empty but well-formed without a root version or a site URL. */
export function createSitemapRoute(options: {
  versions: DocVersion[];
  source: (versionId: string) => DocsSource | undefined;
  /** The public origin plus base path, as `seoMetadata` takes it. */
  siteUrl: string | undefined;
}): { GET: () => Promise<Response> } {
  return {
    GET: async () => {
      const { siteUrl } = options;
      const latest = options.versions.find((version) => version.latest);
      const source = latest ? options.source(latest.id) : undefined;
      const urls =
        siteUrl && source
          ? pagesInUrlOrder(source).map((page) => canonicalUrl(siteUrl, page.slugs))
          : [];
      return new Response(renderSitemap(urls), {
        headers: { "content-type": SITEMAP_CONTENT_TYPE, "x-content-type-options": "nosniff" },
      });
    },
  };
}
