import type { SortedResult } from "fumadocs-core/search";

/**
 * Semantic half of the hybrid docs search. The model is a Model2Vec static
 * embedding table (one vector per WordPiece token), so embedding a text is a
 * tokenize, a row lookup, and a mean: no transformer, worker, or WebAssembly,
 * and the build and the browser run this same code on the same bytes, so the
 * document vectors and the query vectors cannot drift apart.
 *
 * Everything here is pure (no DOM, no Node APIs), so the build script
 * (`apps/docs/scripts/semantic-index.mjs`) and the browser client share it.
 */

/** Tokens per embedded section: the title and heading lead, so truncation drops only the tail. */
export const MAX_TOKENS = 256;

/** Pages the vector search returns, best first. */
const VECTOR_CANDIDATES = 30;
/** Highlighted matches kept under each keyword page, so one page's many hits can't push the next pages off screen. */
const KEYWORD_MATCHES = 2;

export interface SemanticPage {
  url: string;
  title: string;
  breadcrumbs?: string[];
}

export interface SemanticSection {
  /** Index into `SemanticIndexMeta.pages`. */
  page: number;
  url: string;
  heading?: string;
}

/** `api/search-semantic/meta.json`: the model's vocabulary, the section table, and the binary file names. */
export interface SemanticIndexMeta {
  format: 1;
  model: string;
  dims: number;
  /** Int8 token embedding table, `vocab.length × dims`. */
  tokens: string;
  /** Int8 section vectors, `sections.length × dims`, in `sections` order. */
  vectors: string;
  vocab: string[];
  pages: SemanticPage[];
  sections: SemanticSection[];
}

export interface EmbeddingModel {
  vocab: Map<string, number>;
  table: Int8Array;
  dims: number;
}

export function createEmbeddingModel(
  vocab: string[],
  table: Int8Array,
  dims: number,
): EmbeddingModel {
  if (table.length !== vocab.length * dims)
    throw new Error("Embedding table/vocabulary size mismatch");
  return { vocab: new Map(vocab.map((token, id) => [token, id])), table, dims };
}

// BERT's punctuation class: every ASCII non-alphanumeric printable, plus Unicode P*.
const PUNCTUATION = /[!-/:-@[-`{-~]|\p{P}/gu;

/**
 * BERT-uncased WordPiece (the tokenizer the Model2Vec table was distilled
 * with): lowercase, strip accents, split on whitespace and punctuation, then
 * greedy longest-match `##` continuation pieces. A word with no complete
 * segmentation is dropped, as Model2Vec drops `[UNK]`.
 */
export function tokenize(text: string, vocab: Map<string, number>): number[] {
  const ids: number[] = [];
  const words = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(PUNCTUATION, " $& ")
    .split(/\s+/);
  for (const word of words) {
    if (!word || word.length > 100) continue;
    const pieces: number[] = [];
    for (let start = 0; start < word.length; ) {
      let end = word.length;
      let id: number | undefined;
      for (; end > start; end--) {
        id = vocab.get(start > 0 ? `##${word.slice(start, end)}` : word.slice(start, end));
        if (id !== undefined) break;
      }
      if (id === undefined) {
        pieces.length = 0;
        break;
      }
      pieces.push(id);
      start = end;
    }
    ids.push(...pieces);
  }
  return ids;
}

/** The unit-length mean of the text's token rows (the table's scale cancels out). */
export function embed(text: string, model: EmbeddingModel): Float32Array {
  const { table, dims } = model;
  const vector = new Float32Array(dims);
  for (const id of tokenize(text, model.vocab).slice(0, MAX_TOKENS)) {
    for (let d = 0; d < dims; d++) vector[d] = (vector[d] ?? 0) + (table[id * dims + d] ?? 0);
  }
  return unit(vector);
}

function unit(vector: Float32Array): Float32Array {
  let squared = 0;
  for (const value of vector) squared += value * value;
  const norm = Math.sqrt(squared) || 1;
  return vector.map((value) => value / norm);
}

/** Symmetric int8 with one global scale; ranking is by dot product, so the scale is never stored. */
export function quantize(values: Float32Array): Int8Array {
  let max = 0;
  for (const value of values) max = Math.max(max, Math.abs(value));
  return Int8Array.from(values, (value) => (max ? Math.round((value / max) * 127) : 0));
}

/** Only same-origin, root-relative URLs from the export are ever navigated to. */
function isDocUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !/^\/[/\\]/.test(value);
}

function plainText(value: unknown): string {
  return String(value ?? "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface ExportRecord {
  id: string;
  page_id: string;
  type: string;
  url: string;
  content: string;
  breadcrumbs?: string[];
}

/**
 * Group fumadocs' advanced static search export (`api/search`) into one
 * section per page heading, with the text the build embeds for each: the page
 * title and heading lead, so a one-to-three-word query still meets them
 * inside the token budget.
 */
export function sectionsFromExport(raw: unknown): {
  pages: SemanticPage[];
  sections: (SemanticSection & { text: string })[];
} {
  const docs = (raw as { type?: string; docs?: { docs?: Record<string, ExportRecord> } })?.docs
    ?.docs;
  if ((raw as { type?: string })?.type !== "advanced" || !docs || typeof docs !== "object") {
    throw new Error("Expected fumadocs' advanced static search export (api/search)");
  }
  const records = Object.values(docs);
  const pages: SemanticPage[] = [];
  const pageIndex = new Map<string, number>();
  for (const record of records) {
    if (record?.type !== "page" || !isDocUrl(record.url)) continue;
    const breadcrumbs = Array.isArray(record.breadcrumbs) ? record.breadcrumbs.map(plainText) : [];
    pageIndex.set(record.id, pages.length);
    pages.push({ url: record.url, title: plainText(record.content), breadcrumbs });
  }
  const sections = new Map<string, SemanticSection & { paragraphs: string[] }>();
  for (const record of records) {
    const page = pageIndex.get(record?.page_id);
    if (page === undefined || !isDocUrl(record.url)) continue;
    let section = sections.get(record.url);
    if (!section) {
      section = { page, url: record.url, paragraphs: [] };
      sections.set(record.url, section);
    }
    if (record.type === "heading") section.heading = plainText(record.content);
    if (record.type === "text") section.paragraphs.push(plainText(record.content));
  }
  return {
    pages,
    sections: [...sections.values()].map(({ paragraphs, ...section }) => {
      const page = pages[section.page];
      const lead = [page?.title, section.heading, ...(page?.breadcrumbs?.slice(1) ?? [])];
      const text = `${lead.filter(Boolean).join(" > ")}\n${[...new Set(paragraphs)].join("\n")}`;
      return { ...section, text };
    }),
  };
}

/**
 * One vector per section: the section's own embedding plus its page's mean
 * section embedding, so a small section scores on what its page is about and
 * not only on its few words (a list of enum values that happens to name
 * "idle" should not outrank the page about idle shutdown).
 */
export function embedSections(
  sections: (SemanticSection & { text: string })[],
  model: EmbeddingModel,
): Float32Array {
  const { dims } = model;
  const own = sections.map((section) => embed(section.text, model));
  const pageSums = new Map<number, Float32Array>();
  sections.forEach((section, row) => {
    const sum = pageSums.get(section.page) ?? new Float32Array(dims);
    own[row]?.forEach((value, d) => {
      sum[d] = (sum[d] ?? 0) + value;
    });
    pageSums.set(section.page, sum);
  });
  const matrix = new Float32Array(sections.length * dims);
  sections.forEach((section, row) => {
    const context = unit(pageSums.get(section.page) ?? new Float32Array(dims));
    matrix.set(unit(own[row]?.map((value, d) => value + (context[d] ?? 0)) ?? context), row * dims);
  });
  return matrix;
}

export interface SemanticIndex {
  meta: SemanticIndexMeta;
  model: EmbeddingModel;
  vectors: Int8Array;
}

/** The best-scoring section of each page, best pages first. */
export function vectorSearch(query: string, index: SemanticIndex): SemanticSection[] {
  const { meta, model, vectors } = index;
  const q = embed(query, model);
  const best = new Map<number, { section: SemanticSection; score: number }>();
  meta.sections.forEach((section, row) => {
    let score = 0;
    for (let d = 0; d < model.dims; d++)
      score += (q[d] ?? 0) * (vectors[row * model.dims + d] ?? 0);
    const previous = best.get(section.page);
    if (score > 0 && (!previous || previous.score < score))
      best.set(section.page, { section, score });
  });
  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, VECTOR_CANDIDATES)
    .map(({ section }) => section);
}

const pageKey = (url: string) => url.split("#")[0] ?? url;

/**
 * Vector rank alone orders the pages. Each page row links to the page, and its
 * best section follows as a heading row linking to that anchor. A page the
 * keyword search also found keeps fumadocs' own highlighted matches under it; a
 * page only the vector search found is synthesized from the index. Pages only
 * the keyword search found follow, so an exact term the vectors miss is still
 * listed.
 */
export function fuseResults(
  keyword: SortedResult[],
  vector: SemanticSection[],
  pages: SemanticPage[],
): SortedResult[] {
  const groups = new Map<string, SortedResult[]>();
  let current: SortedResult[] | undefined;
  for (const item of keyword) {
    if (item.type === "page") {
      current = [item];
      groups.set(pageKey(item.url), current);
    } else if (current && current.length <= KEYWORD_MATCHES) {
      current.push(item);
    }
  }
  const ranked = vector.flatMap((section): SortedResult[] => {
    const page = pages[section.page];
    if (!page) return [];
    const key = pageKey(page.url);
    const [head, ...matches] = groups.get(key) ?? [];
    groups.delete(key);
    const best: SortedResult[] =
      section.heading && !matches.some((match) => match.url === section.url)
        ? [
            {
              id: `semantic:${section.url}`,
              type: "heading",
              url: section.url,
              content: section.heading,
            },
          ]
        : [];
    return [
      head ?? {
        id: `semantic:${key}`,
        type: "page",
        url: page.url,
        content: page.title,
        breadcrumbs: page.breadcrumbs,
      },
      ...best,
      ...matches,
    ];
  });
  return [...ranked, ...[...groups.values()].flat()];
}
