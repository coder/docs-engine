import { stripCodeTitle } from "@coder/docs-config";
import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { findPath } from "fumadocs-core/page-tree";
import { createFromSource } from "fumadocs-core/search/server";
import { isValidElement } from "react";
import type { ReactNode } from "react";
import { withPagesInUrlOrder } from "./page-order.js";
import type { DocsSource } from "./types.js";

// Anything tag-shaped. `[^>]*` deliberately admits `<`, matching how an HTML
// parser tokenizes (`<b<b>` is one tag named `b<b`), so a split opener like
// `<scr<b>ipt>` can never expose an inner tag the strip pass missed.
const TAG_LIKE = /<[^>]*>/g;

// A tag-shaped span is real markup only if it looks like markup structurally:
// a comment/doctype/processing instruction (`<!--`, `<!`, `<?`), a close tag
// (`</name>`), a self-closing form (`.../>`), or an open tag carrying
// attributes (a name followed by whitespace and more content). A bare `<word>`
// with nothing after the name is a prose placeholder — `<template>`,
// `<organization>`, `<your-token>` — and is entity-escaped rather than
// stripped, so it stays searchable. Names are deliberately not consulted:
// `<template>`, `<data>`, `<var>`, `<select>` and a dozen other HTML element
// names are Coder's own vocabulary far more often than they are markup in docs
// prose. The classification is cosmetic, not load-bearing for security: every
// angle bracket that survives stripping is escaped regardless.
function isHtmlMarkup(tagLike: string): boolean {
  if (tagLike.startsWith("<!") || tagLike.startsWith("<?")) return true;
  if (tagLike.startsWith("</")) return true;
  if (tagLike.endsWith("/>")) return true;
  return /^<[a-zA-Z][^\s/>]*\s[^>]*>$/.test(tagLike);
}

const NAMED_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// Decode the character references markdown prose realistically carries. One
// single pass, so `&amp;lt;` becomes the harmless text `&lt;` and never a
// second-round `<`.
function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos|nbsp));/gi,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (named) return NAMED_ENTITIES[named.toLowerCase()] ?? match;
      const code = hex ? Number.parseInt(hex, 16) : Number(dec);
      // Reject NUL (`&#0;`) and lone surrogates (`&#xD800;`) too: not
      // exploitable, but junk in a JSON file other tools consume.
      if (
        !Number.isInteger(code) ||
        code <= 0 ||
        (code >= 0xd800 && code <= 0xdfff) ||
        code > 0x10ffff
      ) {
        return " ";
      }
      try {
        return String.fromCodePoint(code);
      } catch {
        return " ";
      }
    },
  );
}

// Strip real HTML tags to a fixpoint (stripping can join fragments into new
// tag-shaped spans), leaving non-markup tag-shaped text in place for the
// escape step in `toSearchText`.
function stripHtmlTags(value: string): string {
  let out = value;
  let prev: string;
  do {
    prev = out;
    out = out.replace(TAG_LIKE, (match) => (isHtmlMarkup(match) ? " " : match));
  } while (out !== prev);
  return out;
}

/**
 * Reduce an indexed string to text that can never parse as markup.
 *
 * `structuredData` is produced at the remark stage, BEFORE
 * `rehypeSanitizeCoderDocs` runs, so raw inline HTML from the corpus survives
 * in it verbatim — and the search dialog re-renders matches with
 * `allowDangerousHtml`, so an indexed `<script>` would execute in every
 * visitor's browser (stored XSS). Strip real HTML tags, decode what remains
 * into plain text, strip again, then entity-escape every surviving angle
 * bracket (`&` first, so escaping cannot compound).
 *
 * The invariant is "no RAW `<` in any indexed string" — entities are allowed
 * and inert: the dialog's remark pass decodes `&lt;` into a **text** node, and
 * `rehype-raw` only reparses raw `html` nodes, so a bracket originating from a
 * character reference can never open a tag even with `allowDangerousHtml`.
 * Escaping instead of deleting keeps prose placeholders like `<template>`,
 * `<your-token>` and inline code like `<user>@<host>` searchable and visible
 * in result snippets, which Coder's CLI docs rely on — markup is recognized by
 * shape (close tag, self-closing, attributes), never by element name, so a
 * bare `<script>` in prose is escaped to inert text rather than removed.
 *
 * Exported for tests; not part of the package surface (`index.ts` does not
 * re-export it).
 */
export function toSearchText(value: string): string {
  const decoded = decodeEntities(stripHtmlTags(value));
  // Decoding can resurrect tag-shaped text (`&lt;script&gt;` -> `<script>`);
  // strip again, then escape whatever brackets remain so nothing raw is left.
  return stripHtmlTags(decoded)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeStructuredData(data: StructuredData): StructuredData {
  return {
    headings: data.headings.map((heading) => ({
      ...heading,
      content: toSearchText(heading.content),
    })),
    contents: data.contents.map((content) => ({
      ...content,
      content: toSearchText(content.content),
    })),
  };
}

// The fields fumadocs-mdx pages carry for indexing. `DocsPageData` does not
// declare them (the page route never reads them), so the index builder reads
// them through this shape — the same duck-typing fumadocs' own default
// `buildIndex` performs.
type IndexablePageData = {
  structuredData?: StructuredData | (() => Promise<StructuredData> | StructuredData);
  load?: () => Promise<{ structuredData?: StructuredData }>;
};

async function loadStructuredData(data: IndexablePageData): Promise<StructuredData> {
  if (data.structuredData) {
    return typeof data.structuredData === "function"
      ? await data.structuredData()
      : data.structuredData;
  }
  if (typeof data.load === "function") {
    const loaded = await data.load();
    if (loaded.structuredData) return loaded.structuredData;
  }
  throw new Error("Cannot find structured data from page, unable to build the search index.");
}

/**
 * A page tree node's label as plain text, for a breadcrumb.
 *
 * `navTitlePlugin` replaces a code title's label with a `<TitleText>`
 * element (`<code>`, for the sidebar and prev/next footer), so a folder or
 * page under the CLI reference hierarchy no longer has a string `name`.
 * `TitleText`'s own `title` prop still carries the original code title, so
 * read that back and strip it the same way a plain-text consumer does,
 * rather than treating the node as unlabelled.
 */
function plainNodeName(name: ReactNode): string | undefined {
  if (typeof name === "string") return name.length > 0 ? name : undefined;
  if (isValidElement(name) && typeof (name.props as { title?: unknown }).title === "string") {
    return stripCodeTitle((name.props as { title: string }).title);
  }
  return undefined;
}

/**
 * A page's ancestor folders' labels, root first, as fumadocs-core's own
 * `buildBreadcrumbs` would return them for a `string`-only page tree — but
 * reading each node's label through `plainNodeName` first, so a code-title
 * folder such as `` `oauth2-provider` `` is not silently dropped. Passing
 * this through `buildIndex` skips `createFromSource`'s fallback, which
 * reads `name` directly and drops any node whose label is not a string.
 */
function breadcrumbsFor(source: DocsSource, page: { url: string; locale?: string }): string[] {
  const pageTree = source.getPageTree(page.locale);
  const path = findPath(pageTree.children, (node) => node.type === "page" && node.url === page.url);
  if (!path) return [];
  path.pop();
  const breadcrumbs: string[] = [];
  const rootName = plainNodeName(pageTree.name);
  if (rootName) breadcrumbs.push(toSearchText(rootName));
  for (const segment of path) {
    const name = plainNodeName(segment.name);
    if (name) breadcrumbs.push(toSearchText(name));
  }
  return breadcrumbs;
}

/**
 * Build the search route for a source.
 */
export function createDocsSearchRoute(source: DocsSource) {
  // The bundle is a fully static export with no server at runtime, so instead
  // of a live search endpoint we emit a build-time search index. `staticGET`
  // writes the Orama index as a static file that the client-side search (see
  // provider.tsx) fetches and queries entirely in the browser, so search works
  // with no server and fully offline. `revalidate = false` keeps the route
  // static under `output: export`.
  //
  // The custom `buildIndex` mirrors fumadocs' default (title/description/url
  // from the page, `structuredData` from the compiled data) but passes every
  // indexed string through `toSearchText`, so raw corpus HTML never reaches
  // the index the search dialog re-renders.
  const { staticGET: GET } = createFromSource(withPagesInUrlOrder(source), {
    // Fumadocs' search ranks by relevance and never sorts results, so the
    // sort index Orama builds by default (content/page_id/type/url) is dead
    // weight: about 28% of the exported index.
    sort: { enabled: false },
    async buildIndex(page) {
      const structuredData = await loadStructuredData(page.data as IndexablePageData);
      const fallbackTitle = (page.path.split("/").pop() ?? page.path).replace(/\.[^.]+$/, "");
      return {
        title: toSearchText(stripCodeTitle(page.data.title ?? fallbackTitle)),
        description: page.data.description ? toSearchText(page.data.description) : undefined,
        url: page.url,
        id: page.url,
        breadcrumbs: breadcrumbsFor(source, page),
        structuredData: sanitizeStructuredData(structuredData),
      };
    },
  });
  return { GET, revalidate: false as const };
}
