import {
  API_REFERENCE_DIR,
  isApiReferenceSlug,
  productForUrl,
  stripCodeTitle,
} from "@coder/docs-config";
import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { findPath } from "fumadocs-core/page-tree";
import { createFromSource } from "fumadocs-core/search/server";
import type { TableOfContents } from "fumadocs-core/toc";
import { isValidElement } from "react";
import type { ReactNode } from "react";
import { withPagesInUrlOrder } from "./page-order.js";
import type { DocsSource } from "./types.js";

// A tag-shaped span is real markup only if it looks like markup structurally:
// a comment/doctype/processing instruction (`<!--`, `<!`, `<?`), a close tag
// (`</name>`), a self-closing form (`.../>`), or an open tag carrying
// attributes (a name followed by whitespace and more content). A bare `<word>`
// with nothing after the name is a prose placeholder (`<template>`,
// `<organization>`, `<your-token>`) and is kept as inert text, so it stays
// searchable. Names are deliberately not consulted: `<template>`, `<data>`,
// `<var>`, `<select>` and a dozen other HTML element names are Coder's own
// vocabulary far more often than they are markup in docs prose. The
// classification is cosmetic, not load-bearing for security: every angle
// bracket that survives stripping is replaced with an inert character.
// `stripHtmlTagsOnce` applies this classification.

const NAMED_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// Decode the character references markdown prose realistically carries, one
// level per call; `toSearchText` repeats it until nothing decodes.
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
// tag-shaped spans). A tag-shaped span runs from `<` to the next `>` and may
// contain `<`, matching how an HTML parser tokenizes (`<scr<b>ipt>`). A `<`
// whose span is not markup is kept and scanning resumes right after it, so a
// real tag later in the same span (`a < b <iframe x>`) is still found.
function stripHtmlTagsOnce(value: string): string {
  const n = value.length;
  // Per-index lookahead tables keep classifying each `<` constant time.
  const nextGt = new Int32Array(n + 1).fill(n);
  const nextSpace = new Int32Array(n + 1).fill(n);
  const nextNameStop = new Int32Array(n + 1).fill(n);
  for (let k = n - 1; k >= 0; k--) {
    const c = value[k] as string;
    nextGt[k] = c === ">" ? k : (nextGt[k + 1] as number);
    nextSpace[k] = /\s/.test(c) ? k : (nextSpace[k + 1] as number);
    nextNameStop[k] = c === ">" || c === "/" ? k : (nextNameStop[k + 1] as number);
  }
  const isMarkupAt = (start: number, end: number): boolean => {
    const c = value[start + 1] as string;
    if (c === "!" || c === "?" || c === "/") return true;
    if (end - 1 > start && value[end - 1] === "/") return true;
    if (!/[a-zA-Z]/.test(c)) return false;
    return (nextSpace[start + 2] as number) < (nextNameStop[start + 2] as number);
  };
  let out = "";
  let i = 0;
  while (i < n) {
    if (value[i] === "<") {
      const end = nextGt[i] as number;
      if (end === n) return out + value.slice(i);
      if (isMarkupAt(i, end)) {
        out += " ";
        i = end + 1;
        continue;
      }
    }
    out += value[i];
    i++;
  }
  return out;
}

function stripHtmlTags(value: string): string {
  let out = value;
  let prev: string;
  do {
    prev = out;
    out = stripHtmlTagsOnce(out);
  } while (out !== prev);
  return out;
}

/**
 * Reduce an indexed string to text that can never parse as markup.
 *
 * `structuredData` is produced at the remark stage, BEFORE
 * `rehypeSanitizeCoderDocs` runs, so raw inline HTML from the corpus survives
 * in it verbatim. Strip real HTML tags, decode character references until none
 * remain (re-stripping what each round forms), then replace every surviving
 * angle bracket with a look-alike (`‹`, `›`).
 *
 * The invariant is "no `<` or `>` and no character reference that decodes to
 * one in any indexed string". The search highlighter re-parses an indexed
 * string as Markdown and writes its text back as raw HTML, so an entity-escaped
 * bracket would be decoded into a live one at query time; only a string with
 * nothing to decode is safe. The dialog also renders hits without raw HTML
 * (`renderSearchMarkdown`), so this is defence in depth. Replacing instead of
 * deleting keeps prose placeholders like `<template>`, `<your-token>` and inline
 * code like `<user>@<host>` searchable and visible in result snippets, which
 * Coder's CLI docs rely on.
 *
 * Exported for tests; not part of the package surface (`index.ts` does not
 * re-export it).
 */
export function toSearchText(value: string): string {
  let out = stripHtmlTags(value);
  let prev: string;
  // Each round only shortens the string, so this terminates.
  do {
    prev = out;
    out = stripHtmlTags(decodeEntities(out));
  } while (out !== prev);
  return out.replace(/</g, "\u2039").replace(/>/g, "\u203a").replace(/\s+/g, " ").trim();
}

function sanitizeStructuredData(data: StructuredData): StructuredData {
  return {
    headings: data.headings.map((heading) => ({
      ...heading,
      content: toSearchText(heading.content),
    })),
    contents: data.contents.map((content) => ({
      ...content,
      // A table row is a Markdown table, which needs its line breaks.
      content:
        content.table === undefined
          ? toSearchText(content.content)
          : content.content.split("\n").map(toSearchText).join("\n"),
    })),
  };
}

// The fields fumadocs-mdx pages carry for indexing. `DocsPageData` does not
// declare them (the page route never reads them), so the index builder reads
// them through this shape — the same duck-typing fumadocs' own default
// `buildIndex` performs.
type IndexablePageData = {
  structuredData?: StructuredData | (() => Promise<StructuredData> | StructuredData);
  toc?: TableOfContents;
  load?: () => Promise<{ structuredData?: StructuredData; toc?: TableOfContents }>;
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

async function loadToc(data: IndexablePageData): Promise<TableOfContents> {
  if (data.toc) return data.toc;
  const loaded = typeof data.load === "function" ? await data.load() : undefined;
  if (loaded?.toc) return loaded.toc;
  throw new Error("Cannot find the table of contents of an API reference page.");
}

/** The generated REST API reference pages, not its hand-written index. */
function isApiReferencePage(slugs: readonly string[]): boolean {
  return isApiReferenceSlug(slugs) && slugs.join("/") !== API_REFERENCE_DIR;
}

const API_ROUTE = /^`?(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/\S*`?$/;

/** Keeps an API reference page's H2 sections and each endpoint's `METHOD /path` line; drops everything deeper. */
function slimApiReference(data: StructuredData, toc: TableOfContents): StructuredData {
  const depth = new Map<string, number>();
  const parent = new Map<string, string | undefined>();
  let h2: string | undefined;
  for (const item of toc) {
    const id = item.url.replace(/^#/, "");
    if (item.depth <= 2) h2 = id;
    depth.set(id, item.depth);
    parent.set(id, h2);
  }
  const depthOf = (id: string): number => {
    const value = depth.get(id);
    if (value === undefined) {
      throw new Error(`API reference heading #${id} is missing from the page's table of contents.`);
    }
    return value;
  };
  return {
    headings: data.headings.filter((heading) => depthOf(heading.id) <= 2),
    contents: data.contents.flatMap((content) => {
      if (content.heading === undefined || depthOf(content.heading) <= 2) return [content];
      if (!API_ROUTE.test(content.content)) return [];
      return [{ ...content, heading: parent.get(content.heading) }];
    }),
  };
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
      const data = page.data as IndexablePageData;
      const structuredData = sanitizeStructuredData(await loadStructuredData(data));
      const fallbackTitle = (page.path.split("/").pop() ?? page.path).replace(/\.[^.]+$/, "");
      return {
        title: toSearchText(stripCodeTitle(page.data.title ?? fallbackTitle)),
        description: page.data.description ? toSearchText(page.data.description) : undefined,
        url: page.url,
        id: page.url,
        tag: productForUrl(page.url).id,
        breadcrumbs: breadcrumbsFor(source, page),
        structuredData: isApiReferencePage(page.slugs ?? [])
          ? slimApiReference(structuredData, await loadToc(data))
          : structuredData,
      };
    },
  });
  return { GET, revalidate: false as const };
}
