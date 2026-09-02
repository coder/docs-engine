import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { createFromSource } from "fumadocs-core/search/server";
import type { DocsSource } from "./types.js";

// Anything tag-shaped. `[^>]*` deliberately admits `<`, matching how an HTML
// parser tokenizes (`<b<b>` is one tag named `b<b`), so a split opener like
// `<scr<b>ipt>` can never expose an inner tag the strip pass missed.
const TAG_LIKE = /<[^>]*>/g;

// The tag name an HTML parser would see for a tag-shaped span: `<` (optionally
// `</`), then everything up to whitespace, `/`, or `>`.
const TAG_NAME = /^<\/?([a-zA-Z][^\s/>]*)/;

// Every element name the WHATWG HTML parser knows (current and obsolete), plus
// the `svg`/`math` foreign-content roots. A tag-shaped span with one of these
// names is real markup and is stripped; any other tag-shaped text (placeholders
// like `<your-token>` or `<organization>`) is prose and is entity-escaped
// instead, so it stays searchable. The set is cosmetic, not load-bearing for
// security: every angle bracket that survives stripping is escaped regardless.
const HTML_TAG_NAMES = new Set(
  `a abbr address area article aside audio b base bdi bdo blockquote body br
   button canvas caption cite code col colgroup data datalist dd del details
   dfn dialog div dl dt em embed fieldset figcaption figure footer form
   h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd
   label legend li link main map mark menu meta meter nav noscript object ol
   optgroup option output p picture pre progress q rp rt ruby s samp script
   search section select slot small source span strong style sub summary sup
   table tbody td template textarea tfoot th thead time title tr track u ul
   var video wbr
   acronym applet basefont bgsound big blink center dir font frame frameset
   isindex keygen listing marquee menuitem nobr noembed noframes param
   plaintext rb rtc spacer strike tt xmp
   svg math`.split(/\s+/),
);

// Real markup: comments/doctypes/processing instructions, and tag-shaped spans
// whose name is an HTML element. `<your-token>` has an unknown name and is NOT
// markup here — it is preserved (escaped) as prose.
function isHtmlMarkup(tagLike: string): boolean {
  if (tagLike.startsWith("<!") || tagLike.startsWith("<?")) return true;
  const name = TAG_NAME.exec(tagLike)?.[1];
  return name !== undefined && HTML_TAG_NAMES.has(name.toLowerCase());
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
 * Escaping instead of deleting keeps prose placeholders like `<your-token>`
 * and inline code like `<user>@<host>` searchable and visible in result
 * snippets, which Coder's CLI docs rely on.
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
