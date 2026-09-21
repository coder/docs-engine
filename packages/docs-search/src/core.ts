import { create, getByID, load, search } from "zbsearch";
import type { ZBSearch } from "zbsearch";
import { CANDIDATE_LIMIT, DIMENSIONS, KEYWORD_WEIGHT, RRF_K, VECTOR_WEIGHT } from "./config.js";

export interface SearchPageResult {
  pageId: string;
  title: string;
  url: string;
  snippet: string;
  score: number;
  keywordRank?: number;
  vectorRank?: number;
  /** The page row navigates here; `url` remains the best matching section. */
  pageUrl?: string;
  breadcrumbs?: string[];
  matches?: SearchMatch[];
}

export interface SearchMatch {
  id: string;
  type: "heading" | "text";
  content: string;
  url: string;
}

export interface SearchChunk {
  id: string;
  page_id: string;
  title: string;
  url: string;
  heading?: string;
  breadcrumbs?: string[];
  content: string;
}

interface IndexedRecord {
  id: string;
  page_id: string;
  type: string;
  content: string;
  url: string;
  breadcrumbs?: string[];
}

export function displayText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`|\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Keep source-relative URLs: Next's router applies the host basePath. */
export function isDocUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !Array.from(value).some((character) => character.charCodeAt(0) < 32) &&
    !/(?:^|\/)\.\.?(?:\/|#|\?|$)/.test(value)
  );
}

const KEYWORD_SCHEMA = {
  content: "string",
  page_id: "string",
  type: "string",
  url: "string",
} as const;
export type KeywordIndex = ZBSearch<typeof KEYWORD_SCHEMA>;

export function createKeywordIndex(raw: unknown): KeywordIndex {
  if (!raw || typeof raw !== "object" || !("type" in raw) || raw.type !== "advanced") {
    throw new Error("Unsupported documentation search export");
  }
  const db = create({ schema: KEYWORD_SCHEMA });
  load(db, raw as unknown as Parameters<typeof load>[1]);
  return db;
}

export async function keywordSearch(
  db: ReturnType<typeof createKeywordIndex>,
  query: string,
): Promise<SearchPageResult[]> {
  if (!query.trim()) return [];
  const found = await search(db, {
    mode: "fulltext",
    term: query,
    properties: ["content"],
    limit: 60,
    groupBy: { properties: ["page_id"], maxResult: 8 },
  });
  const pages: SearchPageResult[] = [];
  for (const group of found.groups ?? []) {
    const page = getByID(db, String(group.values[0])) as unknown as IndexedRecord | undefined;
    if (!page || !isDocUrl(page.url)) continue;
    const hit = group.result.find((item) => item.document.type === "text") ?? group.result[0];
    const record = hit?.document as unknown as IndexedRecord | undefined;
    pages.push({
      pageId: page.id,
      title: displayText(page.content),
      url: record && isDocUrl(record.url) ? record.url : page.url,
      snippet: displayText(record?.content ?? page.content),
      score: group.result[0]?.score ?? 0,
      pageUrl: page.url,
      breadcrumbs: page.breadcrumbs?.map(displayText),
      matches: group.result.flatMap((hit) => {
        const match = hit.document as unknown as IndexedRecord;
        if ((match.type !== "heading" && match.type !== "text") || !isDocUrl(match.url)) return [];
        return [
          { id: match.id, type: match.type, content: displayText(match.content), url: match.url },
        ];
      }),
    });
    if (pages.length === CANDIDATE_LIMIT) break;
  }
  return pages;
}

export interface VectorIndex {
  chunks: SearchChunk[];
  values: Float32Array;
}

/** A compact exact index avoids duplicating vectors in JSON/document stores. */
export function createVectorIndex(chunks: SearchChunk[], bytes: ArrayBuffer): VectorIndex {
  if (bytes.byteLength !== chunks.length * DIMENSIONS * 4)
    throw new Error("Vector/chunk size mismatch");
  const view = new DataView(bytes);
  const values = new Float32Array(chunks.length * DIMENSIONS);
  for (let row = 0; row < chunks.length; row++) {
    const chunk = chunks[row];
    if (
      !chunk ||
      !isDocUrl(chunk.url) ||
      !isDocUrl(chunk.page_id) ||
      typeof chunk.title !== "string" ||
      typeof chunk.content !== "string" ||
      (chunk.heading !== undefined && typeof chunk.heading !== "string") ||
      (chunk.breadcrumbs !== undefined &&
        (!Array.isArray(chunk.breadcrumbs) ||
          chunk.breadcrumbs.some((item) => typeof item !== "string")))
    )
      throw new Error("Invalid search chunk");
    let squared = 0;
    for (let col = 0; col < DIMENSIONS; col++) {
      const offset = row * DIMENSIONS + col;
      const value = view.getFloat32(offset * 4, true);
      if (!Number.isFinite(value)) throw new Error("Non-finite document embedding");
      values[offset] = value;
      squared += value * value;
    }
    if (squared <= 0) throw new Error("Empty document embedding");
    const norm = Math.sqrt(squared);
    for (let col = 0; col < DIMENSIONS; col++) {
      const offset = row * DIMENSIONS + col;
      values[offset] = (values[offset] ?? 0) / norm;
    }
  }
  return { chunks, values };
}

export function vectorSearch(
  index: VectorIndex,
  query: number[] | Float32Array,
): SearchPageResult[] {
  if (query.length !== DIMENSIONS || query.some((v) => !Number.isFinite(v)))
    throw new Error("Invalid query embedding");
  let squared = 0;
  for (const value of query) squared += value * value;
  const norm = Math.sqrt(squared);
  if (!norm) return [];
  const normalized = Float32Array.from(query, (value) => value / norm);
  const pages = new Map<string, SearchPageResult>();
  for (const [row, chunk] of index.chunks.entries()) {
    let score = 0;
    const offset = row * DIMENSIONS;
    for (let col = 0; col < DIMENSIONS; col++) {
      score += (normalized[col] ?? 0) * (index.values[offset + col] ?? 0);
    }
    const previous = pages.get(chunk.page_id);
    if (score <= 0 || (previous && previous.score >= score)) continue;
    const heading = displayText(chunk.heading ?? "");
    const snippet = displayText(chunk.content);
    const matches: SearchMatch[] = [];
    if (heading) {
      matches.push({
        id: `${chunk.id}:heading`,
        type: "heading",
        content: heading,
        url: chunk.url,
      });
    }
    if (snippet && snippet !== heading && snippet !== displayText(chunk.title)) {
      matches.push({ id: `${chunk.id}:text`, type: "text", content: snippet, url: chunk.url });
    }
    pages.set(chunk.page_id, {
      pageId: chunk.page_id,
      title: displayText(chunk.title),
      url: chunk.url,
      snippet,
      score,
      pageUrl: chunk.page_id,
      breadcrumbs: chunk.breadcrumbs,
      matches,
    });
  }
  return [...pages.values()]
    .sort((a, b) => b.score - a.score || a.pageId.localeCompare(b.pageId))
    .slice(0, CANDIDATE_LIMIT);
}

/** Fixed 3:1 contribution of semantic rank to keyword rank; scores are not confidence. */
export function fuseResults(
  keyword: SearchPageResult[],
  vector: SearchPageResult[],
): SearchPageResult[] {
  const merged = new Map<string, SearchPageResult>();
  for (const [kind, weight, list] of [
    ["keywordRank", KEYWORD_WEIGHT, keyword],
    ["vectorRank", VECTOR_WEIGHT, vector],
  ] as const) {
    const seen = new Set<string>();
    for (const [i, result] of list.slice(0, CANDIDATE_LIMIT).entries()) {
      if (seen.has(result.pageId)) continue;
      seen.add(result.pageId);
      const combined = merged.get(result.pageId) ?? { ...result, score: 0 };
      combined.score += weight / (RRF_K + i + 1);
      combined[kind] = i + 1;
      if (kind === "vectorRank") {
        combined.url = result.url;
        combined.snippet = result.snippet;
        combined.pageUrl = result.pageUrl ?? combined.pageUrl;
        combined.breadcrumbs = result.breadcrumbs ?? combined.breadcrumbs;
        // Lead with the semantic section, then keep distinct keyword matches
        // beneath the same page instead of flattening away their headings.
        const matches = [...(result.matches ?? []), ...(combined.matches ?? [])];
        const seenMatches = new Set<string>();
        combined.matches = matches
          .filter((match) => {
            const key = JSON.stringify([match.type, match.url, match.content]);
            if (seenMatches.has(key)) return false;
            seenMatches.add(key);
            return true;
          })
          .slice(0, 8);
      }
      merged.set(result.pageId, combined);
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.score - a.score || a.pageId.localeCompare(b.pageId))
    .slice(0, CANDIDATE_LIMIT);
}
