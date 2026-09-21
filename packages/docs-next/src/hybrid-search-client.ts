import type { SortedResult } from "fumadocs-core/search";
import type { SearchPageResult } from "@coder/docs-search";

export type HybridSearchResult = SearchPageResult;

type WorkerReply =
  | { type: "ready" }
  | { type: "semantic-ready" }
  | { type: "error"; scope: "keyword" | "semantic"; message: string }
  | {
      type: "results";
      id: number;
      mode: "keyword" | "hybrid";
      results: HybridSearchResult[];
    };

export interface HybridSearchSnapshot {
  results: HybridSearchResult[] | null;
  isLoading: boolean;
  mode: "keyword" | "hybrid";
  semanticStatus: "loading" | "ready" | "unavailable";
  error?: string;
}

const INITIAL_SNAPSHOT: HybridSearchSnapshot = {
  results: null,
  isLoading: false,
  mode: "keyword",
  semanticStatus: "loading",
};

type SearchWorker = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;

interface ClientOptions {
  locale?: string;
  /** Dependency seams for testing startup, failures, and asynchronous replies. */
  baseUrl?: string;
  fetchManifest?: typeof fetch;
  createWorker?: (url: URL) => SearchWorker;
  keywordSearch?: (query: string) => Promise<SortedResult[]>;
}

/** Keep archived versions and Next's basePath on asset requests, not result URLs. */
export function semanticManifestUrl(searchUrl: URL): URL {
  const url = new URL(searchUrl);
  url.pathname = `${url.pathname.replace(/\/$/, "")}-semantic/manifest.json`;
  url.search = "";
  url.hash = "";
  return url;
}

/** Decode indexed entities into React text, removing only Fumadocs' highlight tags. */
export function plainSearchText(value: string): string {
  const entities: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return value
    .replace(/<\/?mark>/g, "")
    .replace(
      /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi,
      (match, hex: string | undefined, decimal: string | undefined, named: string | undefined) => {
        if (named) return entities[named.toLowerCase()] ?? match;
        const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
        if (code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return " ";
        return String.fromCodePoint(code);
      },
    );
}

function keywordPages(items: SortedResult[]): HybridSearchResult[] {
  const pages: HybridSearchResult[] = [];
  for (const item of items) {
    if (item.type === "page") {
      pages.push({
        pageId: item.id,
        title: plainSearchText(item.content),
        url: item.url,
        snippet: "",
        score: 1 / (pages.length + 1),
        keywordRank: pages.length + 1,
        pageUrl: item.url,
        breadcrumbs: item.breadcrumbs?.map(plainSearchText),
        matches: [],
      });
    } else {
      const page = pages.at(-1);
      if (page) {
        const content = plainSearchText(item.content);
        if (!page.snippet) page.snippet = content;
        page.matches?.push({ id: item.id, type: item.type, content, url: item.url });
      }
    }
  }
  return pages;
}

/**
 * One worker per mounted native search dialog. It survives closing/reopening;
 * neither the model nor either index is requested before the first opening.
 * Query IDs prevent slow embeddings from replacing a newer short query.
 */
export function createHybridSearchClient(from: string, options: ClientOptions = {}) {
  let snapshot = INITIAL_SNAPSHOT;
  const listeners = new Set<() => void>();
  let worker: SearchWorker | undefined;
  let started = false;
  let ready = false;
  let useFallback = false;
  let query = "";
  let requestId = 0;
  let generation = 0;
  let abort: AbortController | undefined;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let queryTimer: ReturnType<typeof setTimeout> | undefined;
  let keywordClient: Promise<(query: string) => Promise<SortedResult[]>> | undefined;

  function update(patch: Partial<HybridSearchSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }

  function clearQueryTimer() {
    clearTimeout(queryTimer);
    queryTimer = undefined;
  }

  async function runFallback(id: number, text: string) {
    const currentGeneration = generation;
    try {
      keywordClient ??= options.keywordSearch
        ? Promise.resolve(options.keywordSearch)
        : import("fumadocs-core/search/client/orama-static").then(({ staticClient }) => {
            const client = staticClient({ from, locale: options.locale });
            return async (value: string) => client.search(value);
          });
      const results = keywordPages(await (await keywordClient)(text));
      if (id === requestId && currentGeneration === generation) {
        update({ results, mode: "keyword", isLoading: false, error: undefined });
      }
    } catch {
      // A model failure is deliberately separate: it never removes working
      // keyword results or turns the whole dialog into an error state.
      if (id === requestId && currentGeneration === generation) {
        update({ isLoading: false, error: "Search is unavailable. Please try again." });
      }
    }
  }

  function fallback() {
    if (useFallback) return;
    useFallback = true;
    ready = false;
    clearTimeout(startupTimer);
    clearQueryTimer();
    worker?.terminate();
    worker = undefined;
    update({ semanticStatus: "unavailable" });
    if (query) void runFallback(++requestId, query);
  }

  function dispatch() {
    if (!query) return;
    const id = ++requestId;
    clearQueryTimer();
    if (useFallback) {
      void runFallback(id, query);
    } else if (ready && worker) {
      try {
        worker.postMessage({ type: "search", id, query });
        // Includes time queued behind another embedding. A broken worker must
        // not leave visitors with an indefinitely pulsing search icon.
        queryTimer = setTimeout(fallback, 30_000);
      } catch {
        fallback();
      }
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => INITIAL_SNAPSHOT,
    start() {
      if (started) return;
      started = true;
      useFallback = false;
      ready = false;
      const currentGeneration = ++generation;
      abort = new AbortController();
      const signal = abort.signal;
      update({ semanticStatus: "loading" });
      startupTimer = setTimeout(fallback, 20_000);
      void (async () => {
        try {
          if (!options.createWorker && typeof Worker === "undefined") {
            fallback();
            return;
          }
          const searchUrl = new URL(from, options.baseUrl ?? document.baseURI);
          const manifestUrl = semanticManifestUrl(searchUrl);
          const response = await (options.fetchManifest ?? fetch)(manifestUrl, { signal });
          if (!response.ok) throw new Error("Semantic search manifest unavailable");
          const manifest: { format?: number; worker?: string } = await response.json();
          if (manifest.format !== 1 || typeof manifest.worker !== "string" || !manifest.worker) {
            throw new Error("Unsupported semantic search manifest");
          }
          if (currentGeneration !== generation || useFallback) return;
          const workerUrl = new URL(manifest.worker, manifestUrl);
          worker = options.createWorker
            ? options.createWorker(workerUrl)
            : new Worker(workerUrl, { type: "module", name: "coder-docs-search" });
          worker.onmessage = (event: MessageEvent<WorkerReply>) => {
            if (currentGeneration !== generation || useFallback) return;
            const reply = event.data;
            if (reply.type === "ready") {
              ready = true;
              clearTimeout(startupTimer);
              dispatch();
            } else if (reply.type === "semantic-ready") {
              update({ semanticStatus: "ready" });
              // Re-rank the existing input automatically; visitors do not
              // need to edit their query after the model finishes loading.
              dispatch();
            } else if (reply.type === "error") {
              if (reply.scope === "keyword") fallback();
              else update({ semanticStatus: "unavailable" });
            } else if (reply.type === "results" && reply.id === requestId) {
              clearQueryTimer();
              if (snapshot.mode === "hybrid" && reply.mode === "keyword") return;
              update({
                results: reply.results,
                mode: reply.mode,
                isLoading: false,
                error: undefined,
              });
            }
          };
          worker.onerror = (event) => {
            event.preventDefault();
            if (currentGeneration === generation) fallback();
          };
          worker.postMessage({
            type: "init",
            searchUrl: searchUrl.href,
            manifestUrl: manifestUrl.href,
          });
        } catch {
          if (currentGeneration === generation && !signal.aborted) fallback();
        }
      })();
    },
    search(value: string) {
      query = value.trim();
      ++requestId;
      clearQueryTimer();
      update({ results: null, mode: "keyword", isLoading: query.length > 0, error: undefined });
      if (query) dispatch();
    },
    dispose() {
      ++generation;
      ++requestId;
      started = false;
      ready = false;
      abort?.abort();
      clearTimeout(startupTimer);
      clearQueryTimer();
      worker?.terminate();
      worker = undefined;
    },
  };
}
