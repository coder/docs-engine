import { createFromSource } from "fumadocs-core/search/server";
import type { DocsSource } from "./types.js";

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
  const { staticGET: GET } = createFromSource(source);
  return { GET, revalidate: false as const };
}
