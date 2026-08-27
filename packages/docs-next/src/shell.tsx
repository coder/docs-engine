import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import type { ReactNode } from "react";
import { createBaseOptions } from "./base-options";
import { DocsProvider } from "./provider";
import type { DocsSource } from "./types";

/**
 * The docs shell: the provider wrapped around the Fumadocs docs layout (sidebar
 * + nav) and the page content. Does NOT render `<html>`/`<body>`; the consumer
 * app owns those so it can set `lang` and load its own fonts.
 */
export function DocsShell({
  source,
  children,
  options,
}: {
  source: DocsSource;
  children: ReactNode;
  options?: Partial<BaseLayoutProps>;
}) {
  return (
    <DocsProvider>
      <DocsLayout tree={source.pageTree} {...createBaseOptions(options)}>
        {children}
      </DocsLayout>
    </DocsProvider>
  );
}
