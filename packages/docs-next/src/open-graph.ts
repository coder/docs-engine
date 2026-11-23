/**
 * The Open Graph and Twitter card metadata a docs page carries, as pure string
 * work over one page's title, description, and place in the tree.
 *
 * The preview image is not generated here and not generated at build time: the
 * public site points every page at coder.com's `/api/dynamic-og` endpoint,
 * which renders an 800x400 PNG from the query string. The docs export is
 * static, so it has no image route of its own, and the endpoint is same-origin
 * with the beta docs, so one place styles the card for both sites.
 *
 * Nothing here ever produces a relative URL. An export served without an
 * endpoint (the offline, air-gapped build) gets no tags at all rather than
 * tags pointing at an image its readers cannot reach.
 */
import { stripCodeTitle } from "@coder/docs-config";
import type { Metadata } from "next";

/**
 * The header line the generator prints above the title.
 *
 * This and `OPEN_GRAPH_SITE_NAME` happen to read the same today, and are still
 * independent knobs: this one is text drawn inside the image, the other is the
 * `og:site_name` a crawler reads. Renaming one leaves the other alone.
 */
export const OPEN_GRAPH_HEADER = "Coder Docs";

/** The card image's dimensions, as the generator renders it. */
export const OPEN_GRAPH_IMAGE_WIDTH = 800;
export const OPEN_GRAPH_IMAGE_HEIGHT = 400;

/** The site name the card carries, beside the page's own title. */
export const OPEN_GRAPH_SITE_NAME = "Coder Docs";

/** The account a Twitter card attributes a shared page to. */
export const OPEN_GRAPH_TWITTER_SITE = "@coderhq";

/**
 * The longest description or badge the image URL carries. The generator draws
 * only so much text, and a crawler or CDN may drop an `og:image` whose URL runs
 * past the couple of kilobytes they commonly allow, so the query string keeps
 * what is rendered and no more.
 */
export const OPEN_GRAPH_TEXT_LIMIT = 200;

/** The parts of a card the image generator renders. */
export interface OpenGraphImageInput {
  /** The page's title; the only field the generator requires. */
  title: string;
  /** The page's description, printed under the title when it has one. */
  description?: string;
  /** The page's section path, e.g. `Administration > Users`. */
  badge?: string;
  /** The line above the title; defaults to `OPEN_GRAPH_HEADER`. */
  header?: string;
}

/**
 * The absolute URL of a page's card image: the generator endpoint with the
 * card's parts as query parameters, encoded with `URLSearchParams`.
 *
 * `endpoint` is an absolute URL (`https://coder.com/api/dynamic-og`), so the
 * result is absolute too: a crawler fetches `og:image` on its own, with no
 * document to resolve a relative URL against.
 */
export function openGraphImageUrl(endpoint: string, input: OpenGraphImageInput): string {
  const params = new URLSearchParams({ title: input.title });
  if (input.description) params.set("description", clampText(input.description));
  if (input.badge) params.set("badge", clampText(input.badge));
  params.set("header", input.header ?? OPEN_GRAPH_HEADER);
  // Assigned through `URL` rather than appended, so an endpoint that ever
  // carries a query string of its own keeps working.
  const url = new URL(endpoint);
  url.search = params.toString();
  return url.toString();
}

/**
 * `text` cut to `OPEN_GRAPH_TEXT_LIMIT` characters at the last word boundary,
 * with an ellipsis standing in for what was dropped. Shorter text is returned
 * as it is.
 */
function clampText(text: string): string {
  if (text.length <= OPEN_GRAPH_TEXT_LIMIT) return text;
  const head = text.slice(0, OPEN_GRAPH_TEXT_LIMIT - 1);
  const lastSpace = head.lastIndexOf(" ");
  return `${(lastSpace > 0 ? head.slice(0, lastSpace) : head).trimEnd()}…`;
}

/** The one member of a Fumadocs source `sectionBadge` reads. */
export interface BadgeSource {
  getPage: (slugs: string[]) => { data: { title?: string; nav_title?: unknown } } | undefined;
}

/**
 * A page's section path: the titles of the pages along its slug, itself
 * included, joined with ` > ` — `admin/users` under an `admin` page titled
 * "Administration" reads `Administration > Users`.
 *
 * Titles come from the source rather than the slug segments, so the badge
 * reads the way the sidebar does: a segment's `nav_title` wins over its
 * `title` when the sync wrote one, and a code title's wrapping backticks are
 * stripped (this is a plain-text meta tag, not rich UI). A segment whose own
 * page is missing (a folder with no index page) or untitled is skipped
 * instead of guessed at, and the root page, which has no segments, has no
 * badge.
 *
 * The page's own title ends the trail, repeating the card's title, because the
 * generator draws the badge as a full breadcrumb and the classic docs pages
 * feed it the same way. Dropping the leaf here would give the two sites
 * different cards for the same page.
 */
export function sectionBadge(source: BadgeSource, slugs: readonly string[]): string | undefined {
  const titles: string[] = [];
  for (let length = 1; length <= slugs.length; length++) {
    const data = source.getPage(slugs.slice(0, length))?.data;
    const title = typeof data?.nav_title === "string" ? data.nav_title : data?.title;
    if (title) titles.push(stripCodeTitle(title));
  }
  return titles.length > 0 ? titles.join(" > ") : undefined;
}

/** A site's card configuration, as a page factory takes it. */
export interface OpenGraphOptions {
  /**
   * Absolute URL of the card-image generator, e.g.
   * `https://coder.com/api/dynamic-og`. Its absence turns the tags off.
   */
  imageEndpoint: string;
  /**
   * The site's public origin plus base path, no trailing slash, e.g.
   * `https://coder.com/beta-docs`. Without it a page carries no `og:url`,
   * since a static export knows no other way to name where it is served.
   */
  siteUrl?: string;
  /** Overrides the generator's header line; defaults to `OPEN_GRAPH_HEADER`. */
  header?: string;
}

/** One page, as `openGraphMetadata` reads it. */
export interface OpenGraphPage {
  /**
   * The page's title. Fumadocs leaves it optional, and it is the one part the
   * image generator requires, so an untitled page gets no card.
   */
  title?: string;
  /** The page's `seo_title`, which replaces `title` in `og:title` and `twitter:title` only. */
  seoTitle?: string;
  description?: string;
  /** The page's section path; refer to `sectionBadge`. */
  badge?: string;
  /**
   * The page's URL segments within the site, version prefix included and base
   * path excluded (the base path is already part of `siteUrl`). `[]` is the
   * site root.
   */
  segments?: readonly string[];
}

/**
 * The `openGraph` and `twitter` fields of a page's Next `Metadata`, ready to
 * spread into `generateMetadata`'s return.
 *
 * Returns `{}` when `options` is absent (or the page has no title), so the
 * page emits no Open Graph or Twitter tags at all: an export with no
 * reachable image generator is better off with no card than with a broken
 * one.
 */
export function openGraphMetadata(
  options: OpenGraphOptions | undefined,
  page: OpenGraphPage,
): Pick<Metadata, "openGraph" | "twitter"> {
  if (!options || !page.title) return {};
  const title = page.title;
  const cardTitle = page.seoTitle ?? title;
  const image = openGraphImageUrl(options.imageEndpoint, {
    title,
    description: page.description,
    badge: page.badge,
    header: options.header,
  });
  return {
    openGraph: {
      type: "article",
      title: cardTitle,
      description: page.description,
      siteName: OPEN_GRAPH_SITE_NAME,
      url: pageUrl(options.siteUrl, page.segments),
      images: [
        {
          url: image,
          width: OPEN_GRAPH_IMAGE_WIDTH,
          height: OPEN_GRAPH_IMAGE_HEIGHT,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      site: OPEN_GRAPH_TWITTER_SITE,
      title: cardTitle,
      description: page.description,
      images: [{ url: image, alt: title }],
    },
  };
}

/**
 * The page's absolute URL: the site URL, the page's segments, and the trailing
 * slash both exports are built with (`trailingSlash: true`), so the canonical
 * link a crawler follows is the one the host serves without a 308.
 */
function pageUrl(
  siteUrl: string | undefined,
  segments: readonly string[] = [],
): string | undefined {
  if (!siteUrl) return undefined;
  const href = `${siteUrl}/${segments.join("/")}`;
  return href.endsWith("/") ? href : `${href}/`;
}
