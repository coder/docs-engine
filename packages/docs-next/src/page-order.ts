import type { DocsSource } from "./types.js";

type SourcePage = ReturnType<DocsSource["getPages"]>[number];

/**
 * A source's pages sorted by URL. The loader returns them in the order the
 * content glob found the files, which changes from build to build, and every
 * file built from the whole list would change with it.
 */
export function pagesInUrlOrder(source: DocsSource): SourcePage[] {
  return [...source.getPages()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/** The same source, with `getPages` in URL order. */
export function withPagesInUrlOrder(source: DocsSource): DocsSource {
  return Object.create(source, { getPages: { value: () => pagesInUrlOrder(source) } });
}
