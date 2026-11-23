"use client";
import {
  DocsContextProvider,
  type DocsContextSource,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
} from "@coder/docs-ui";
import type { SearchProviderProps } from "fumadocs-ui/contexts/search";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { lazy } from "react";

// Its own chunk, so a provider without `hybrid` never downloads it.
const HybridSearchDialog = lazy(() => import("./hybrid-search.js"));
const DocsSearchDialog = lazy(() => import("./search-dialog.js"));

/** Props accepted by the fumadocs Next.js `RootProvider` (the default `provider`). */
type FumadocsRootProviderProps = ComponentProps<typeof RootProvider>;

/**
 * The embed seam: options an embedding host uses to reconfigure what
 * `DocsProvider` otherwise hardwires to fumadocs' Next.js defaults (audit
 * findings: no non-Next provider, a fixed `/api/search` endpoint and
 * root-absolute version hrefs, an unnamespaced/un-disableable theme layer, and
 * a search hotkey with no opt-out). Every field is optional and defaults to
 * today's behavior, so existing callers are unaffected.
 */
export interface DocsProviderOptions {
  /** Search dialog configuration. */
  search?: {
    /**
     * `false` disables the search dialog and its Ctrl/Cmd+K hotkey entirely.
     *
     * @defaultValue `true`
     */
    enabled?: boolean;
    /** Overrides fumadocs' default Ctrl/Cmd+K hotkey binding. */
    hotKey?: SearchProviderProps["hotKey"];
    /**
     * URL the static search client downloads its Orama index from. Forwarded
     * to fumadocs as the static search client's `from` option.
     *
     * @defaultValue fumadocs' own default, `/api/search`
     */
    from?: string;
    /** Fuse keyword results with the `<from>-semantic/` index, keyword-only until it loads. @defaultValue `false` */
    hybrid?: boolean;
    /** Label each result with its product, for an index that holds more than one. @defaultValue `false` */
    productLabels?: boolean;
  };
  /**
   * Forwarded verbatim to the underlying provider's `theme` prop (fumadocs
   * supports at least `enabled`, `storageKey`, and `nonce`, on top of
   * `next-themes`' own options). Lets an embedding host disable the theme
   * layer, namespace its `localStorage` key, or add a CSP nonce to its inline
   * script.
   */
  theme?: FumadocsRootProviderProps["theme"];
  /**
   * Component used instead of the fumadocs Next.js `RootProvider`, so a
   * non-Next host (a Vite SPA, an in-product embed) can supply
   * `fumadocs-ui/provider/base` or its own.
   *
   * @defaultValue the fumadocs Next.js `RootProvider`
   */
  provider?: ComponentType<FumadocsRootProviderProps>;
}

function buildSearchProp(
  search: DocsProviderOptions["search"],
): NonNullable<FumadocsRootProviderProps["search"]> {
  // fumadocs spreads `options` into the dialog's props.
  const options: { type: "static"; api?: string; productLabels?: boolean } = { type: "static" };
  if (search?.from !== undefined) options.api = search.from;
  if (search?.productLabels) options.productLabels = true;

  const prop: NonNullable<FumadocsRootProviderProps["search"]> = {
    SearchDialog: DocsSearchDialog,
    options,
  };
  if (search?.enabled !== undefined) prop.enabled = search.enabled;
  if (search?.hotKey !== undefined) prop.hotKey = search.hotKey;
  if (search?.hybrid) prop.SearchDialog = HybridSearchDialog;
  return prop;
}

export function DocsProvider({
  children,
  context,
  options,
}: {
  children: ReactNode;
  /**
   * Where conditional docs content gets its deployment context.
   * The public site and the offline export omit this (or pass a
   * static context) and render fail-closed; the in-product embed passes
   * `{ fetch }` over the deployment's existing authenticated API. Prerendered
   * HTML always carries the fail-closed state; a fetched context resolves in
   * the browser.
   */
  context?: DocsContextSource;
  /** The embed seam (search, theme, provider); refer to `DocsProviderOptions`. */
  options?: DocsProviderOptions;
}) {
  // Client-side search: `staticGET` (created by createDocsSearchRoute in
  // search.ts) emits the Orama search index as a static file at build time, and
  // the `static` client
  // fetches and queries it entirely in the browser, so search works with no
  // server and fully offline.
  const Provider = options?.provider ?? RootProvider;
  const providerProps: FumadocsRootProviderProps = {
    search: buildSearchProp(options?.search),
    ...(options?.theme !== undefined ? { theme: options.theme } : {}),
  };
  return (
    <Provider {...providerProps}>
      <DocsContextProvider source={context ?? FAIL_CLOSED_DOCS_RENDER_CONTEXT}>
        {children}
      </DocsContextProvider>
    </Provider>
  );
}
