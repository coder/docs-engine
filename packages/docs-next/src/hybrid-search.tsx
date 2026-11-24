"use client";
import type { SearchClient } from "fumadocs-core/search/client";
import { experimental_useSearch } from "fumadocs-core/search/client";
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
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchGoal } from "./search-analytics.js";
import { SearchResultItem, renderSearchTable, useActiveProduct } from "./search-markdown.js";
import {
  type SemanticIndex,
  type SemanticIndexMeta,
  createEmbeddingModel,
  fuseResults,
  vectorSearch,
} from "./semantic-search.js";

// Semantic search is an enhancement: a stalled download must not hold the dialog.
const FETCH_TIMEOUT_MS = 30_000;

async function fetchOk(url: URL): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response;
}

// `<from>-semantic/meta.json` names its tables relative to itself; the document base keeps any basePath or asset prefix.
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

const loads = new Map<string, Promise<SemanticIndex | undefined>>();
const ready = new Map<string, SemanticIndex>();

/** Starts (once per index URL) the semantic index download; a failure is retried on the next call. */
export function preloadSemanticIndex(from: string): Promise<SemanticIndex | undefined> {
  let load = loads.get(from);
  if (!load) {
    load = loadSemanticIndex(from).then(
      (index) => {
        ready.set(from, index);
        return index;
      },
      (error: unknown) => {
        loads.delete(from);
        console.warn("Semantic search unavailable, using keyword search only:", error);
        return undefined;
      },
    );
    loads.set(from, load);
  }
  return load;
}

/** fumadocs' static keyword client, fused with the semantic index once it has loaded; never waits for it. Both sides keep to `product` when it is given. */
export function hybridSearchClient(
  from: string,
  product?: string,
  keyword: SearchClient = staticClient({ from, tag: product }),
): SearchClient {
  return {
    async search(query) {
      void preloadSemanticIndex(from);
      const results = await keyword.search(query);
      const semantic = ready.get(from);
      if (!semantic) return results;
      return fuseResults(
        query,
        results,
        vectorSearch(query, semantic, product),
        semantic.meta.pages,
      );
    },
  };
}

function renderResult(props: Parameters<typeof SearchResultItem>[0] & { onClick: () => void }) {
  return <SearchResultItem {...props} />;
}

/** fumadocs' default search dialog (minus tags and links) over `hybridSearchClient`. */
export default function HybridSearchDialog({
  api = "/api/search",
  ...props
}: SharedProps & { api?: string }) {
  const product = useActiveProduct();
  const client = useMemo(() => hybridSearchClient(api, product), [api, product]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    let active = true;
    preloadSemanticIndex(api).then((index) => active && setLoaded(Boolean(index)));
    return () => {
      active = false;
    };
  }, [api, props.open]);
  // Re-run the current query once the semantic index arrives.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `loaded` re-runs the current query once the semantic index arrives.
  const run = useCallback((query: string) => client.search(query), [client, loaded]);
  const search = experimental_useSearch(run);
  const sendSearchGoal = useSearchGoal(search.search, props.open, search.data);
  return (
    <SearchDialog {...search} {...props} onSelect={sendSearchGoal}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList Item={renderResult} Table={renderSearchTable} />
      </SearchDialogContent>
    </SearchDialog>
  );
}
