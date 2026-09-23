"use client";
import type { SearchClient } from "fumadocs-core/search/client";
import { useDocsSearch } from "fumadocs-core/search/client";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from "fumadocs-ui/components/dialog/search";
import type { SharedProps } from "fumadocs-ui/contexts/search";
import { useMemo } from "react";
import {
  type SemanticIndex,
  type SemanticIndexMeta,
  createEmbeddingModel,
  fuseResults,
  vectorSearch,
} from "./semantic-search.js";

async function fetchOk(url: URL): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response;
}

/**
 * The semantic index sits beside the keyword index (`<from>-semantic/`, written
 * by apps/docs/scripts/semantic-index.mjs); resolving against the document keeps
 * any basePath or version asset prefix already baked into `from`.
 */
async function loadSemanticIndex(from: string): Promise<SemanticIndex> {
  const base = new URL(`${from}-semantic/`, document.baseURI);
  const meta: SemanticIndexMeta = await (await fetchOk(new URL("meta.json", base))).json();
  const bytes = async (file: string) =>
    new Int8Array(await (await fetchOk(new URL(file, base))).arrayBuffer());
  const [table, vectors] = await Promise.all([bytes(meta.tokens), bytes(meta.vectors)]);
  if (vectors.length !== meta.sections.length * meta.dims)
    throw new Error("Semantic vectors/sections size mismatch");
  return { meta, model: createEmbeddingModel(meta.vocab, table, meta.dims), vectors };
}

// One download per index URL for the page's lifetime, like fumadocs' static client.
const indexes = new Map<string, Promise<SemanticIndex | undefined>>();

/**
 * fumadocs' static keyword client, fused with the semantic index when it
 * loads. Both downloads start on the first query; if the semantic half fails,
 * search stays keyword-only.
 */
export function hybridSearchClient(from: string): SearchClient {
  const keyword = staticClient({ from });
  return {
    async search(query) {
      let index = indexes.get(from);
      if (!index) {
        index = loadSemanticIndex(from).catch((error: unknown) => {
          console.warn("Semantic search unavailable, using keyword search only:", error);
          return undefined;
        });
        indexes.set(from, index);
      }
      const [results, semantic] = await Promise.all([keyword.search(query), index]);
      if (!semantic) return results;
      return fuseResults(results, vectorSearch(query, semantic), semantic.meta.pages);
    },
  };
}

/** fumadocs' default search dialog (minus tags and links) over `hybridSearchClient`. */
export default function HybridSearchDialog({
  api = "/api/search",
  ...props
}: SharedProps & { api?: string }) {
  const client = useMemo(() => hybridSearchClient(api), [api]);
  const { search, setSearch, query } = useDocsSearch({ client });
  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList items={query.data !== "empty" ? query.data : null} />
      </SearchDialogContent>
    </SearchDialog>
  );
}
