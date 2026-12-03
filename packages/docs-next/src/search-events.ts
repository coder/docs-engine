"use client";
import { trackDocsEvent } from "@coder/docs-config/client";
import type { SearchResult } from "fumadocs-core/search/client";
import { useEffect, useRef } from "react";

export const SEARCH_TERM_MAX_LENGTH = 100;
const SEARCH_TERM_MIN_LENGTH = 2;

/** The number of results a search found, counting each row of a table. */
export function countResults(data: SearchResult | undefined): number | null {
  if (!data) return null;
  return data.items.reduce(
    (count, item) => count + (item.type === "table" ? item.rows.length : 1),
    0,
  );
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /[^\s@]+@[^\s@]+\.[^\s@]+/g,
  // Long token-like runs, except snake_case identifiers of short words (CODER_*, coder_*).
  /(?<![\w+/=-])(?![A-Za-z][A-Za-z0-9]{0,15}(?:_[A-Za-z0-9]{1,16})+(?![\w+/=-]))[\w+/=-]{32,}/g,
];

/** The query as sent to analytics: emails and long token-like runs redacted, whitespace collapsed, trimmed and capped. */
export function searchTerm(query: string): string {
  const redacted = SECRET_PATTERNS.reduce(
    (text, pattern) => text.replace(pattern, "[redacted]"),
    query,
  );
  return redacted.replace(/\s+/g, " ").trim().slice(0, SEARCH_TERM_MAX_LENGTH);
}

/** Sends one `docs_search` event when a search dialog closes after the reader typed a query; `onSelect` marks that a result was opened. */
export function useSearchEvent({
  open,
  search,
  data,
  product,
}: {
  open: boolean;
  search: string;
  data?: SearchResult;
  product: string;
}) {
  const latest = useRef({ search, data, product });
  latest.current = { search, data, product };
  const session = useRef({ startedWith: "", resultOpened: false });
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    const final = latest.current;
    if (open) {
      session.current = { startedWith: final.search, resultOpened: false };
      return;
    }
    const term = searchTerm(final.search);
    if (final.search === session.current.startedWith || term.length < SEARCH_TERM_MIN_LENGTH)
      return;
    trackDocsEvent("docs_search", {
      search_term: term,
      results_count: final.data?.query === final.search ? (countResults(final.data) ?? 0) : 0,
      product: final.product,
      result_opened: session.current.resultOpened,
    });
  }, [open]);
  return {
    onSelect() {
      session.current.resultOpened = true;
    },
  };
}
