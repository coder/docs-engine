import { productForUrl } from "@coder/docs-config/client";
import type { SortedResult } from "fumadocs-core/search";

// Pure Model2Vec embedding and ranking, shared by the index build and the browser so their vectors match.

/** Tokens per embedded section: the title and heading lead, so truncation drops only the tail. */
export const MAX_TOKENS = 256;

const VECTOR_SECTION_CANDIDATES = 30;
const VECTOR_PAGE_CANDIDATES = 30;
/** Reciprocal rank fusion constant and the vector side's share. */
const RRF_K = 60;
const VECTOR_WEIGHT = 0.75;
/** The vector side's share when a keyword hit quotes the query, so keyword hits lead and vector-only pages follow. */
const EXACT_VECTOR_WEIGHT = 0.25;

/** Whether a keyword hit contains the whole query, ignoring case. */
export function hasExactMatch(query: string, keyword: SortedResult[]): boolean {
  const needle = query.trim().toLowerCase();
  return needle !== "" && keyword.some((item) => item.content.toLowerCase().includes(needle));
}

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

/** `api/search-semantic/meta.json`: vocabulary, sections, and the int8 table URLs relative to it. */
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

/** Downweight tokens found across many pages, using the same weighted table for sections and queries. */
export function createCorpusEmbeddingModel(
  sections: (SemanticSection & { text: string })[],
  model: EmbeddingModel,
): EmbeddingModel {
  const pages = new Map<number, Set<number>>();
  for (const section of sections) {
    let tokens = pages.get(section.page);
    if (!tokens) {
      tokens = new Set();
      pages.set(section.page, tokens);
    }
    for (const token of tokenize(section.text, model.vocab)) tokens.add(token);
  }
  if (pages.size === 0) return model;
  const frequencies = new Uint32Array(model.vocab.size);
  for (const tokens of pages.values()) {
    for (const token of tokens) frequencies[token] = (frequencies[token] ?? 0) + 1;
  }
  const weights = Float32Array.from(frequencies, (count) => Math.log(1 + pages.size / (1 + count)));
  const table = quantize(
    Float32Array.from(
      model.table,
      (value, i) => value * (weights[Math.floor(i / model.dims)] ?? 1),
    ),
  );
  return { ...model, table };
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
// BertNormalizer's clean_text (control characters other than whitespace) and handle_chinese_chars.
const CONTROL = /[^\P{C}\t\n\r]|\ufffd/gu;
const CJK =
  /[\u{4e00}-\u{9fff}\u{3400}-\u{4dbf}\u{20000}-\u{2a6df}\u{2a700}-\u{2b73f}\u{2b740}-\u{2b81f}\u{2b820}-\u{2ceaf}\u{f900}-\u{faff}\u{2f800}-\u{2fa1f}]/gu;

/** BERT-uncased WordPiece; a word with no full segmentation is dropped, as Model2Vec drops `[UNK]`. */
export function tokenize(text: string, vocab: Map<string, number>): number[] {
  const ids: number[] = [];
  const words = text
    .replace(CONTROL, "")
    .replace(CJK, " $& ")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(PUNCTUATION, " $& ")
    .split(/\s+/);
  for (const word of words) {
    if (!word || word.length > 100) continue;
    const pieces: number[] = [];
    for (let start = 0; start < word.length;) {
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

/** One section per page heading from the advanced `api/search` export, led by title and heading. */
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

/** Each section's embedding plus its page's mean, so a small section also scores on its page's topic. */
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

/** The strongest sections plus each top page's best match, so long pages cannot crowd out other pages; only the given product's pages when one is named. */
export function vectorSearch(
  query: string,
  index: SemanticIndex,
  product?: string,
): SemanticSection[] {
  const { meta, model, vectors } = index;
  const q = embed(query, model);
  const candidates: { section: SemanticSection; score: number }[] = [];
  const inProduct = meta.pages.map(
    (page) => product === undefined || productForUrl(page.url).id === product,
  );
  meta.sections.forEach((section, row) => {
    if (!inProduct[section.page]) return;
    let score = 0;
    for (let d = 0; d < model.dims; d++)
      score += (q[d] ?? 0) * (vectors[row * model.dims + d] ?? 0);
    if (score > 0) candidates.push({ section, score });
  });
  const pages = new Set<number>();
  return candidates
    .sort((a, b) => b.score - a.score)
    .filter(({ section }, rank) => {
      const firstOnPage = !pages.has(section.page) && pages.size < VECTOR_PAGE_CANDIDATES;
      if (firstOnPage) pages.add(section.page);
      return firstOnPage || rank < VECTOR_SECTION_CANDIDATES;
    })
    .map(({ section }) => section);
}

const pageKey = (url: string) => url.split("#")[0] ?? url;

function exactResultMatch(query: string, item: SortedResult): number {
  const normalize = (text: string) =>
    text
      .replace(/<\/?mark>/g, "")
      .replace(/[`*]|\\(?=[\p{P}\p{S}])/gu, "")
      .trim()
      .toLowerCase();
  const needle = normalize(query);
  const content = normalize(item.content);
  if (!needle) return 0;
  if (content === needle) return item.type === "page" ? 4 : item.type === "heading" ? 2 : 1;
  const words = content.split(/[^\p{L}\p{N}_-]+/u);
  return item.type === "page" && needle.split(/\s+/).every((word) => words.includes(word)) ? 3 : 0;
}

interface RankedMatch {
  item: SortedResult;
  exact: number;
  score: number;
}

// Fuse section URLs; a page's best section sets its position, without promoting its siblings.
export function fuseResults(
  query: string,
  keyword: SortedResult[],
  vector: SemanticSection[],
  pages: SemanticPage[],
): SortedResult[] {
  if (vector.length === 0) return keyword;
  const headers = new Map<string, SortedResult>();
  const candidates = new Map<string, RankedMatch>();
  const vectorWeight = hasExactMatch(query, keyword) ? EXACT_VECTOR_WEIGHT : VECTOR_WEIGHT;
  for (const item of keyword) {
    if (item.type === "page") headers.set(pageKey(item.url), item);
    const exact = exactResultMatch(query, item);
    const match = candidates.get(item.url);
    if (!match) {
      candidates.set(item.url, {
        item,
        exact,
        score: (1 - vectorWeight) / (RRF_K + candidates.size + 1),
      });
    } else if (
      exact > match.exact ||
      (exact === match.exact && item.type === "heading" && match.item.type === "text")
    ) {
      match.item = item;
      match.exact = exact;
    }
  }
  const seen = new Set<string>();
  vector.forEach((section, rank) => {
    const page = pages[section.page];
    if (!page || seen.has(section.url)) return;
    seen.add(section.url);
    const key = pageKey(page.url);
    let head = headers.get(key);
    if (!head) {
      head = {
        id: `semantic:${key}`,
        type: "page",
        url: page.url,
        content: page.title,
        breadcrumbs: page.breadcrumbs,
      };
      headers.set(key, head);
    }
    let match = candidates.get(section.url);
    if (!match) {
      const item: SortedResult = section.heading
        ? {
            id: `semantic:${section.url}`,
            type: "heading",
            url: section.url,
            content: section.heading,
          }
        : head;
      match = { item, exact: exactResultMatch(query, item), score: 0 };
      candidates.set(section.url, match);
    }
    match.score += vectorWeight / (RRF_K + rank + 1);
  });
  const ranked = [...candidates.values()].sort((a, b) => b.exact - a.exact || b.score - a.score);
  const groups = new Map<string, SortedResult[]>();
  for (const { item } of ranked) {
    const key = pageKey(item.url);
    const head = headers.get(key);
    if (!head) continue;
    let group = groups.get(key);
    if (!group) {
      group = [head];
      groups.set(key, group);
    }
    if (item.type !== "page") group.push(item);
  }
  const exactPages = ranked.filter((match) => match.exact).map(({ item }) => pageKey(item.url));
  const firstVector = vector
    .map((section) => pages[section.page])
    .find((page) => page !== undefined);
  const firstKeyword = keyword.find((item) => item.type === "page");
  const order = new Set([
    ...exactPages,
    firstVector && pageKey(firstVector.url),
    vectorWeight === VECTOR_WEIGHT && firstKeyword && pageKey(firstKeyword.url),
    ...groups.keys(),
  ]);
  return [...order].flatMap((key) => (key ? (groups.get(key) ?? []) : []));
}
