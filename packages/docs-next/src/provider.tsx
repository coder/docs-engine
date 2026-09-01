"use client";
import {
  DocsContextProvider,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  type DocsContextSource,
} from "@coder/docs-ui";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";

export function DocsProvider({
  children,
  context,
}: {
  children: ReactNode;
  /**
   * Where conditional docs content gets its deployment context (decision:
   * DOCS-770). The public site and the offline export omit this (or pass a
   * static context) and render fail-closed; the in-product embed passes
   * `{ fetch }` over the deployment's existing authenticated API. Prerendered
   * HTML always carries the fail-closed state; a fetched context resolves in
   * the browser.
   */
  context?: DocsContextSource;
}) {
  // Client-side search: `staticGET` (created by createDocsSearchRoute in
  // search.ts) emits the Orama search index as a static file at build time, and
  // the `static` client
  // fetches and queries it entirely in the browser, so search works with no
  // server and fully offline.
  return (
    <RootProvider search={{ options: { type: "static" } }}>
      <DocsContextProvider source={context ?? FAIL_CLOSED_DOCS_RENDER_CONTEXT}>
        {children}
      </DocsContextProvider>
    </RootProvider>
  );
}
