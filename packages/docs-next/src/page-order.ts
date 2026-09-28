import type { DocsSource } from "./types.js";

type SourcePage = ReturnType<DocsSource["getPages"]>[number];

/**
 * A source's pages sorted by URL. The loader returns them in content file
 * path order, which is stable but is not the order a reader sees; every file
 * built from the whole list (the search index, `llms.txt`) follows the URLs
 * instead, so moving a file without changing its URL leaves them unchanged.
 */
export function pagesInUrlOrder(source: DocsSource): SourcePage[] {
  return [...source.getPages()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/** The same source, with `getPages` in URL order. */
export function withPagesInUrlOrder(source: DocsSource): DocsSource {
  return Object.create(source, { getPages: { value: () => pagesInUrlOrder(source) } });
}
