import { Copyright, type DocsContextSource } from "@coder/docs-ui";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import type { ReactNode } from "react";
import { createBaseOptions } from "./base-options.js";
import { DocsProvider, type DocsProviderOptions } from "./provider.js";
import type { DocsSource } from "./types.js";

/**
 * The docs shell: the provider wrapped around the Fumadocs docs layout (sidebar
 * + nav) and the page content, with the legal copyright notice in the sidebar
 * footer. Does NOT render `<html>`/`<body>`; the consumer app owns those so it
 * can set `lang` and load its own fonts.
 */
export function DocsShell({
  source,
  children,
  options,
  sidebarBanner,
  copyrightYear,
  context,
  providerOptions,
}: {
  source: DocsSource;
  children: ReactNode;
  options?: Partial<BaseLayoutProps>;
  /**
   * Content for the top of the sidebar, above the nav tree (the version-switcher
   * slot). Rendered as the Fumadocs sidebar `banner`.
   */
  sidebarBanner?: ReactNode;
  /**
   * Year for the footer copyright notice. Defaults to the current year computed
   * here, in a server component, so a static export bakes the year of the build.
   * A frozen offline export pins its build year by passing this explicitly.
   */
  copyrightYear?: number;
  /**
   * Deployment context source for conditional content, forwarded to
   * `DocsProvider` (refer to its docstring). Omitted, gating fails closed.
   */
  context?: DocsContextSource;
  /**
   * The embed seam (search, theme, provider), forwarded to `DocsProvider`
   * unchanged; refer to `DocsProviderOptions`.
   */
  providerOptions?: DocsProviderOptions;
}) {
  const year = copyrightYear ?? new Date().getFullYear();
  return (
    <DocsProvider context={context} options={providerOptions}>
      <DocsLayout
        tree={source.pageTree}
        sidebar={{
          banner: sidebarBanner,
          footer: <Copyright year={year} className="text-xs text-fd-muted-foreground" />,
        }}
        {...createBaseOptions(options)}
      >
        {children}
      </DocsLayout>
    </DocsProvider>
  );
}
