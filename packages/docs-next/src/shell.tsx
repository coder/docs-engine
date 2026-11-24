import type { DocsProduct } from "@coder/docs-config/client";
import type * as PageTree from "fumadocs-core/page-tree";
import { Copyright, type DocsContextSource } from "@coder/docs-ui";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import type { ReactNode } from "react";
import { createBaseOptions, homeLinkItem } from "./base-options.js";
import { MobileDrawerKeyboard } from "./drawer-keyboard.js";
import { HomeLink } from "./home-link.js";
import { DocsProvider, type DocsProviderOptions } from "./provider.js";
import { ProductSwitcher } from "./product-switcher.js";
import { productRoots } from "./product-roots.js";
import { SidebarFolder } from "./sidebar-folder.js";
import { SidebarLandmarks } from "./sidebar-landmarks.js";
import { SidebarScrollbar } from "./sidebar-scrollbar.js";
import { SkipLinkFocus } from "./skip-link-focus.js";
import { slimPageTree } from "./slim-tree.js";
import { TocSmoothScroll } from "./toc-smooth-scroll.js";
import type { DocsSource } from "./types.js";
import { UserContentAnchors } from "./user-content-anchors.js";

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
 * The docs shell: the provider wrapped around a "Skip to content" link (the
 * first tab stop), the Fumadocs docs layout (sidebar + nav) and the page
 * content, with the legal copyright notice in the sidebar footer and, when
 * `homeUrl` is set, the links back to the main site.
 * Does NOT render `<html>`/`<body>`; the consumer app owns those so it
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
  primaryProduct,
  topBanner,
  copyrightYear,
  homeUrl,
  sidebarFooter,
  context,
  providerOptions,
  tree,
}: {
  source: DocsSource;
  /** The sidebar tree, when it differs from the source's own page tree. */
  tree?: PageTree.Root;
  children: ReactNode;
  options?: Partial<BaseLayoutProps>;
  /**
   * Content for the top of the sidebar, above the nav tree (the version-switcher
   * slot). Rendered as the Fumadocs sidebar `banner`.
   */
  sidebarBanner?: ReactNode;
  /**
   * The Coder entry of the product switcher (`CODER_PRODUCT`), rendered above
   * `sidebarBanner` when the source's page tree holds a product root folder
   * (`productRootsPlugin`). Without product roots, or without this, no
   * switcher renders and the banner slot is exactly `sidebarBanner`.
   */
  primaryProduct?: DocsProduct;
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
   * The main site the docs belong to, `https://coder.com/`. Set, the sidebar
   * footer gets a link to it (refer to `HomeLink`), in the desktop sidebar and
   * the mobile drawer alike, labelled with the URL's host, and the icon bar
   * leads with Coder's mark linking to it (refer to `homeLinkItem`). Unset,
   * neither renders: the offline export and a preview have no public site to
   * send a reader to. The header mark keeps linking to the docs home either
   * way.
   */
  homeUrl?: string;
  /**
   * Extra content for the sidebar footer, above the home link and the
   * copyright notice (the cookie preferences control on the public site).
   * Rendered in the desktop sidebar and the mobile drawer alike.
   */
  sidebarFooter?: ReactNode;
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
  const baseOptions = createBaseOptions(options);
  const banner =
    primaryProduct && productRoots(source.pageTree).length > 0 ? (
      <div className="flex flex-col gap-3">
        <ProductSwitcher primary={primaryProduct} />
        {sidebarBanner}
      </div>
    ) : (
      sidebarBanner
    );
  const links = homeUrl ? [homeLinkItem(homeUrl), ...(baseOptions.links ?? [])] : baseOptions.links;
  return (
    <DocsProvider context={context} options={providerOptions}>
      <a href="#nd-page" className="docs-skip-link">
        Skip to content
      </a>
      {/*
        A DOM slot only: the banner it holds positions itself (it floats over
        the content and takes no layout space), so the slot has no size and
        no styling of its own. It exists so the banner sits outside the
        Fumadocs layout tree and so tests and stylesheets can find it.
      */}
      <div data-top-banner="">{topBanner}</div>
      <SidebarLandmarks />
      <DocsLayout
        tree={slimPageTree(tree ?? source.pageTree)}
        tabs={false}
        sidebar={{
          banner,
          components: { Folder: SidebarFolder },
          footer: (
            <>
              {/*
                One column for the small print, so the cookie control, the
                home link, and the copyright notice share one text size, one
                color, and one gap instead of each carrying its own margin.
                The desktop sidebar adds space above it (docs-theme
                brand.css), where it follows the icon bar directly.
              */}
              <div
                data-sidebar-small-print=""
                className="flex flex-col items-start gap-0.5 text-xs text-fd-muted-foreground"
              >
                {sidebarFooter}
                {homeUrl ? <HomeLink href={homeUrl} /> : null}
                <Copyright year={year} className="mt-1" />
              </div>
              <SidebarScrollbar />
            </>
          ),
        }}
        {...baseOptions}
        links={links}
      >
        <MobileDrawerKeyboard />
        {children}
      </DocsLayout>
      <UserContentAnchors />
      <TocSmoothScroll />
      <SkipLinkFocus />
    </DocsProvider>
  );
}
