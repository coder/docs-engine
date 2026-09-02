import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { createFromSource } from "fumadocs-core/search/server";
import type { DocsSource } from "./types.js";

// Anything tag-shaped. `[^>]*` deliberately admits `<`, so a split opener like
// `<scr<b>ipt>` collapses across passes of the fixpoint loop below.
const TAG_LIKE = /<[^>]*>/g;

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
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return " ";
      try {
        return String.fromCodePoint(code);
      } catch {
        return " ";
      }
    },
  );
}

function stripTagLike(value: string): string {
  let out = value;
  let prev: string;
  do {
    prev = out;
    out = out.replace(TAG_LIKE, " ");
  } while (out !== prev);
  return out;
}

/**
 * Reduce an indexed string to plain text with no markup left in it.
 *
 * `structuredData` is produced at the remark stage, BEFORE
 * `rehypeSanitizeCoderDocs` runs, so raw inline HTML from the corpus survives
 * in it verbatim — and the search dialog re-renders matches with
 * `allowDangerousHtml`, so an indexed `<script>` would execute in every
 * visitor's browser (stored XSS). Strip tags, decode what remains into plain
 * text, and drop any angle bracket that survives, so no indexed string can
 * ever parse as markup.
 *
 * Exported for tests; not part of the package surface (`index.ts` does not
 * re-export it).
 */
export function toSearchText(value: string): string {
  const decoded = decodeEntities(stripTagLike(value));
  // Decoding can resurrect tag-shaped text (`&lt;script&gt;` -> `<script>`);
  // strip again, then drop stray brackets so no `<` remains at all.
  return stripTagLike(decoded).replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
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
  // the index the search dialog re-renders (DOCS-792).
  const { staticGET: GET } = createFromSource(source, {
    async buildIndex(page) {
      const structuredData = await loadStructuredData(page.data as IndexablePageData);
      const fallbackTitle = (page.path.split("/").pop() ?? page.path).replace(/\.[^.]+$/, "");
      return {
        title: toSearchText(page.data.title ?? fallbackTitle),
        description: page.data.description ? toSearchText(page.data.description) : undefined,
        url: page.url,
        id: page.url,
        structuredData: sanitizeStructuredData(structuredData),
      };
    },
  });
  return { GET, revalidate: false as const };
}
