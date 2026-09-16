import { Copyright, type DocsContextSource } from "@coder/docs-ui";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import type { ReactNode } from "react";
import { createBaseOptions } from "./base-options.js";
import { DocsProvider, type DocsProviderOptions } from "./provider.js";
import type { DocsSource } from "./types.js";

/**
 * `DocsShell`'s embed seam: `DocsProviderOptions` minus `provider`. `DocsShell`
 * always renders fumadocs' Next.js `DocsLayout`, whose sidebar calls
 * `usePathname()` from `fumadocs-core/framework` and throws ("You need to wrap
 * your application inside `FrameworkProvider`.") unless it's wrapped in
 * fumadocs' Next `RootProvider` (which supplies that context from
 * `next/navigation`). Swapping in a non-Next `provider` — the base
 * `RootProvider`, say — would crash inside fumadocs the moment the sidebar
 * renders. The seam's `provider` field is for `DocsProvider` alone, used
 * directly in place of `DocsShell` by a non-Next host; refer to its docstring.
 */
export type DocsShellProviderOptions = Omit<DocsProviderOptions, "provider">;

/**
 * The docs shell: the provider wrapped around the Fumadocs docs layout (sidebar
 * + nav) and the page content, with the legal copyright notice in the sidebar
 * footer. Does NOT render `<html>`/`<body>`; the consumer app owns those so it
 * can set `lang` and load its own fonts.
 *
 * Next.js-only: always renders fumadocs' Next `DocsLayout`, so `providerOptions`
 * cannot carry a custom `provider` (refer to `DocsShellProviderOptions`). A
 * non-Next host renders `DocsProvider` directly instead.
 */
export function DocsShell({
  source,
  children,
  options,
  sidebarBanner,
  topBanner,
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
   * Content rendered full-width above the docs layout (the beta banner slot).
   * Distinct from `sidebarBanner`, which the version switcher occupies.
   */
  topBanner?: ReactNode;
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
   * The embed seam (search, theme), forwarded to `DocsProvider` unchanged;
   * refer to `DocsShellProviderOptions`. Does NOT accept `provider`: `DocsShell`
   * always renders fumadocs' Next `DocsLayout`, which requires the Next
   * provider.
   */
  providerOptions?: DocsShellProviderOptions;
}) {
  // `providerOptions` is typed without `provider` above so this is a type error
  // for a TS caller, but a JS caller (or one asserting past the type) can still
  // pass it — checked at runtime so the failure is this clear message instead
  // of fumadocs' "You need to wrap your application inside `FrameworkProvider`."
  // thrown deep inside the sidebar.
  if (providerOptions && "provider" in providerOptions) {
    throw new Error(
      "DocsShell renders fumadocs' Next.js DocsLayout and requires the Next provider; " +
        "providerOptions.provider is not supported here. Render DocsProvider directly " +
        "instead of DocsShell to use a custom provider.",
    );
  }
  const year = copyrightYear ?? new Date().getFullYear();
  return (
    <DocsProvider context={context} options={providerOptions}>
      {/*
        The slot, not the banner, is sticky: `position: sticky` pins an element
        only within its containing block, and this wrapper is exactly the
        banner's height, so a sticky banner inside it would scroll away with
        it. Pinning the wrapper keeps the row at the viewport top while
        @coder/docs-theme reserves --fd-banner-height for it. Empty, the
        wrapper has no height and the classes do nothing.
      */}
      <div data-top-banner="" className="sticky top-0 z-40">
        {topBanner}
      </div>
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
