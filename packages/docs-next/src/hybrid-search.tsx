"use client";
import type { SearchClient, SearchResultItem as ListItem } from "fumadocs-core/search/client";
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
  type SearchItemType,
} from "fumadocs-ui/components/dialog/search";
import type { SharedProps } from "fumadocs-ui/contexts/search";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
const QUERY_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "for",
  "with",
  "in",
  "on",
  "at",
  "by",
  "from",
  "how",
  "can",
  "i",
  "my",
  "is",
  "are",
  "do",
  "does",
]);

function keywordSearchClient(from: string, tag?: string): SearchClient {
  const client = staticClient({ from, tag, search: { threshold: 0 } });
  return {
    search(query) {
      const words = query.split(/\s+/).filter((word) => !QUERY_STOP_WORDS.has(word.toLowerCase()));
      return client.search(words.join(" ").trim() || query);
    },
  };
}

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
  keyword: SearchClient = keywordSearchClient(from, product),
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
  onOpenChange,
  ...props
}: SharedProps & { api?: string }) {
  const product = useActiveProduct();
  const client = useMemo(() => hybridSearchClient(api, product), [api, product]);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const expanding = useRef(false);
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
  const { onSearchChange, ...search } = experimental_useSearch(run);
  const items = useMemo((): (SearchItemType | ListItem)[] | null => {
    if (!search.data) return null;
    const groups: ListItem[][] = [];
    for (const item of search.data.items) {
      if (item.type === "page") groups.push([item]);
      else groups.at(-1)?.push(item);
    }
    return groups.flatMap((group): (SearchItemType | ListItem)[] => {
      const head = group[0];
      if (!head || group.length <= 3 || expanded.has(head.id)) return group;
      const remaining = group.length - 3;
      return [
        ...group.slice(0, 3),
        {
          id: `expand:${head.id}`,
          type: "action",
          node: `Show ${remaining} more ${remaining === 1 ? "match" : "matches"}`,
          onSelect() {
            expanding.current = true;
            setExpanded((previous) => new Set([...previous, head.id]));
          },
        },
      ];
    });
  }, [search.data, expanded]);
  return (
    <SearchDialog
      {...search}
      {...props}
      onSearchChange={(value) => {
        setExpanded(new Set());
        onSearchChange(value);
      }}
      onOpenChange={(open) => {
        // Fumadocs closes after selecting an action; expanding a group must keep the dialog open.
        if (!expanding.current) onOpenChange(open);
        expanding.current = false;
      }}
    >
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList items={items} Item={renderResult} Table={renderSearchTable} />
      </SearchDialogContent>
    </SearchDialog>
  );
}
