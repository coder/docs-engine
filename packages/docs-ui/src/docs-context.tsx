"use client";

import {
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  parseDocsRenderContext,
  type DocsRenderContext,
} from "@coder/docs-config";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Where the per-deployment render context comes from (decision: DOCS-770).
 * A static value serves the public site and the offline export (typically
 * `FAIL_CLOSED_DOCS_RENDER_CONTEXT`); the in-product embed passes a fetcher
 * over the deployment's existing authenticated API surface.
 */
export type DocsContextSource =
  | DocsRenderContext
  | {
      fetch: () => Promise<DocsRenderContext>;
      /**
       * Change this to refetch, for example when the reader switches
       * deployment. The fetcher itself is deliberately not a dependency:
       * callers pass an inline `{ fetch }`, whose identity changes on every
       * render, and keying on it would refetch in a loop.
       */
      refreshKey?: string;
    };

// `null` means "not resolved": the fetch is pending, failed, or no provider is
// mounted. Every consumer treats `null` as fail-closed.
const DocsContext = createContext<DocsRenderContext | null>(null);

function isStatic(source: DocsContextSource): source is DocsRenderContext {
  return !("fetch" in source);
}

/**
 * Provide the deployment context to the gate components. Until a fetched
 * context resolves and validates, consumers see `null` and FAIL CLOSED: gated
 * content is hidden rather than leaked (DOCS-774). A rejected or malformed
 * fetch stays closed and logs a warning; it never throws into the tree.
 */
export function DocsContextProvider({
  source,
  children,
}: {
  source?: DocsContextSource;
  children: ReactNode;
}) {
  const staticValue = source !== undefined && isStatic(source) ? source : null;
  const fetcher = source !== undefined && !isStatic(source) ? source : null;
  const [fetched, setFetched] = useState<DocsRenderContext | null>(null);

  // The effect runs the latest fetcher without depending on its identity, so an
  // inline `{ fetch }` (the natural way to write this at a call site) cannot
  // turn every re-render into another request.
  const fetchRef = useRef(fetcher?.fetch);
  fetchRef.current = fetcher?.fetch;

  const hasFetcher = fetcher !== null;
  const refreshKey = fetcher?.refreshKey ?? "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is a caller-controlled change signal, not a value the effect reads; dropping it would leave a new deployment gated on the old context
  useEffect(() => {
    // Whatever a previous fetcher resolved describes a previous deployment.
    // Drop it first: gating on a stale context is the one thing this provider
    // must never do.
    setFetched(null);
    const run = fetchRef.current;
    if (!hasFetcher || !run) return;
    let cancelled = false;
    run()
      .then((raw) => {
        const ctx = parseDocsRenderContext(raw);
        if (!cancelled) setFetched(ctx);
      })
      .catch((error) => {
        console.warn("[docs-ui] docs render context unavailable, gating stays closed:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [hasFetcher, refreshKey]);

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
    return ctx.features[feature] === true ? <>{children}</> : null;
  }
  return null;
}

/**
 * Render one deployment value inline (from `<span data-var="...">` markers).
 * Unknown names and unresolved context render nothing.
 */
export function Var({ name }: { name: string }) {
  const ctx = useDocsRenderContext();
  const value = ctx?.vars[name];
  return value === undefined ? null : <>{value}</>;
}

export { FAIL_CLOSED_DOCS_RENDER_CONTEXT };
