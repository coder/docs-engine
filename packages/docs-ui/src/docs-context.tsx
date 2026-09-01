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
 */
export type DocsContextSource = DocsRenderContext | { fetch: () => Promise<DocsRenderContext> };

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
  const [fetched, setFetched] = useState<DocsRenderContext | null>(null);

  useEffect(() => {
    if (source === undefined || isStatic(source)) return;
    let cancelled = false;
    source
      .fetch()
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
  }, [source]);

  return <DocsContext.Provider value={staticValue ?? fetched}>{children}</DocsContext.Provider>;
}

/** The resolved deployment context, or `null` while unresolved (fail closed). */
export function useDocsRenderContext(): DocsRenderContext | null {
  return useContext(DocsContext);
}

/**
 * Gate a block of docs content on the deployment context. Exactly one of
 * `cond` (required license tier) or `feature` (required feature flag) applies;
 * anything unresolved, unknown, or unspecified renders nothing (fail closed).
 * The sync pipeline emits this from `<div data-cond="...">` /
 * `<div data-feature="...">` markers (decision: DOCS-768).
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
