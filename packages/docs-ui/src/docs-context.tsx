"use client";

import {
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  parseDocsRenderContext,
  type DocsRenderContext,
} from "@coder/docs-config";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Where the per-deployment render context comes from (decision: DOCS-770).
 * A static value serves the public site and the offline export (typically
 * `FAIL_CLOSED_DOCS_RENDER_CONTEXT`); the in-product embed passes a fetcher
 * over the deployment's existing authenticated API surface.
 *
 * A fetcher source should be memoized by the host (module scope or `useMemo`):
 * the provider keys the fetch — and its in-flight dedupe — on the object's
 * identity, so an inline object literal recreated per render starts a new
 * fetch on every render.
 *
 * That identity keying is also the caching contract: a successfully resolved
 * context is pinned for the lifetime of the source object, so "the deployment
 * context changed" is only expressible by handing the provider a *new* source
 * object. Only a failed fetch is evicted (a fresh mount may retry it).
 */
export type DocsContextSource = DocsRenderContext | { fetch: () => Promise<DocsRenderContext> };

// `null` means "not resolved": the fetch is pending, failed, or no provider is
// mounted. Every consumer treats `null` as fail-closed.
const DocsContext = createContext<DocsRenderContext | null>(null);

function isStatic(source: DocsContextSource): source is DocsRenderContext {
  return !("fetch" in source);
}

// Retry a rejected fetch a bounded number of times with a short linear
// backoff, then give up (the provider stays fail-closed). A malformed payload
// is deterministic — a schema violation will not fix itself on retry — so a
// parse failure fails closed immediately instead of spending the retry budget.
const FETCH_RETRIES = 2;
const RETRY_BACKOFF_MS = 250;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(source: {
  fetch: () => Promise<DocsRenderContext>;
}): Promise<DocsRenderContext> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= FETCH_RETRIES; attempt++) {
    if (attempt > 0) await delay(RETRY_BACKOFF_MS * attempt);
    let raw: DocsRenderContext;
    try {
      raw = await source.fetch();
    } catch (error) {
      lastError = error;
      continue;
    }
    return parseDocsRenderContext(raw);
  }
  throw lastError;
}

// One retry-wrapped fetch per source object: re-renders, strict-mode effect
// replays, and remounts that pass the same (memoized) source share a single
// promise instead of refetching. A final failure evicts the entry so a fresh
// mount may try again; the already-mounted provider does not loop.
const inFlightBySource = new WeakMap<object, Promise<DocsRenderContext>>();

function resolveContext(source: {
  fetch: () => Promise<DocsRenderContext>;
}): Promise<DocsRenderContext> {
  let pending = inFlightBySource.get(source);
  if (pending === undefined) {
    pending = fetchWithRetry(source);
    pending.catch(() => inFlightBySource.delete(source));
    inFlightBySource.set(source, pending);
  }
  return pending;
}

type FetchState =
  | { status: "pending" }
  | { status: "resolved"; ctx: DocsRenderContext }
  | { status: "failed" };

/**
 * Provide the deployment context to the gate components. Until a fetched
 * context resolves and validates, consumers see `null` and FAIL CLOSED: gated
 * content is hidden rather than leaked (DOCS-774). A rejected fetch is retried
 * a bounded number of times; a malformed payload fails immediately. Either way
 * the provider stays closed and logs a warning; it never throws into the tree.
 */
export function DocsContextProvider({
  source,
  children,
}: {
  source?: DocsContextSource;
  children: ReactNode;
}) {
  const staticValue = source !== undefined && isStatic(source) ? source : null;
  const [fetchState, setFetchState] = useState<FetchState>({ status: "pending" });

  useEffect(() => {
    if (source === undefined || isStatic(source)) return;
    let cancelled = false;
    resolveContext(source)
      .then((ctx) => {
        if (!cancelled) setFetchState({ status: "resolved", ctx });
      })
      .catch((error) => {
        if (cancelled) return;
        setFetchState({ status: "failed" });
        console.warn("[docs-ui] docs render context unavailable, gating stays closed:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [source]);

  const fetched = fetchState.status === "resolved" ? fetchState.ctx : null;
  return <DocsContext.Provider value={staticValue ?? fetched}>{children}</DocsContext.Provider>;
}

/** The resolved deployment context, or `null` while unresolved (fail closed). */
export function useDocsRenderContext(): DocsRenderContext | null {
  return useContext(DocsContext);
}

/**
 * Gate a block of docs content on the deployment context. Exactly one of
 * `cond` (required license tier) or `feature` (required feature flag) applies;
 * anything unresolved, unknown, ambiguous, or unspecified renders nothing (fail
 * closed). The sync pipeline emits this from `<div data-cond="...">` /
 * `<div data-feature="...">` markers (decision: DOCS-768).
 *
 * Gating controls what is DISPLAYED. Gated content is compiled into the bundle
 * every reader downloads, so it is not a way to keep anything secret.
 */
export function Gate({
  cond,
  feature,
  children,
}: {
  cond?: string;
  feature?: string;
  children?: ReactNode;
}) {
  const ctx = useDocsRenderContext();
  if (!ctx) return null;
  // Two conditions on one gate have no defined precedence, so refuse to guess.
  if (cond !== undefined && feature !== undefined) return null;
  if (cond !== undefined) {
    return cond === ctx.license ? <>{children}</> : null;
  }
  if (feature !== undefined) {
    // `Object.hasOwn` keeps prototype-chain names (`__proto__`, `constructor`)
    // from ever reaching the comparison; only the deployment's own flags count.
    return Object.hasOwn(ctx.features, feature) && ctx.features[feature] === true ? (
      <>{children}</>
    ) : null;
  }
  return null;
}

/**
 * Render one deployment value inline (from `<span data-var="...">` markers).
 * Unknown names and unresolved context render nothing. The lookup only sees
 * the context's own string values: a bare index walks the prototype chain, so
 * `data-var="__proto__"` in the corpus would hand `Object.prototype` to React
 * and crash the static-export render.
 */
export function Var({ name }: { name: string }) {
  const ctx = useDocsRenderContext();
  if (!ctx || !Object.hasOwn(ctx.vars, name)) return null;
  const value = ctx.vars[name];
  return typeof value === "string" ? <>{value}</> : null;
}

export { FAIL_CLOSED_DOCS_RENDER_CONTEXT };
