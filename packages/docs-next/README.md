# @coder/docs-next

The Fumadocs App Router (Next.js) adapter: building blocks for a docs site.[^origin]
Each export is a small factory or component you wire into your own Next.js `app/` directory; the package never owns `<html>`/`<body>`, `next.config`, `source.config.ts`, or the content pipeline, so the consumer app stays in control of the build.

All building blocks take a `source`: the object returned by Fumadocs' `loader()`, typed here as `DocsSource`.

## Exports

- `DocsProvider` wraps the app in the Fumadocs `RootProvider` configured for static (client-side, offline) search.
  Marked `"use client"`.
  Accepts an optional `options` object, the embed seam: every field defaults to today's behavior, so existing callers are unaffected.
  `options.search.enabled: false` disables the search dialog and its Ctrl/Cmd+K hotkey.
  `options.search.hotKey` overrides the hotkey binding.
  `options.search.from` sets the URL the static search client downloads its Orama index from, in place of fumadocs' own default, `/api/search`.
  `options.theme` is forwarded verbatim to the underlying provider's `theme` prop (fumadocs supports at least `enabled`, `storageKey`, and `nonce`), letting a host disable the theme layer, namespace its `localStorage` key, or add a CSP nonce.
  `options.provider` replaces the fumadocs Next.js `RootProvider` with another component (for example `fumadocs-ui/provider/base`), for a non-Next host.
  With the default provider, fumadocs' links go through a Next `Link` that leaves full URLs to the browser; a provider passed here keeps its own framework's link.
  This field is honoured by `DocsProvider` only (refer to the "Non-Next host" example below); `DocsShell`'s `providerOptions` rejects it, both as a type error and at runtime.
- `createBaseOptions(overrides?)` returns the Fumadocs `BaseLayoutProps` for the nav: the Coder brand mark, the "Coder Docs" title, the icon bar's social links (`socialLinkItems()`: the `coder/coder` GitHub repository, then X, LinkedIn, Discord, and YouTube as coder.com's footer lists them), each opening in a new tab with an accessible name that says so, and `DisplaySettings` as the layout's `slots.themeSwitch`.
  Any top-level key in `overrides` wins over the defaults.
- `baseOptions()` is `createBaseOptions()` with no overrides.
- `DisplayPreferencesScript` is a tiny inline script for each root layout's `<head>`.
  It copies the reader's stored contrast and motion choices (`localStorage` keys `docs-contrast` and `docs-motion`) onto `<html>` as `data-contrast` and `data-motion` before first paint, which the `@coder/docs-theme` preference rules read.
  A missing, unknown, or unreadable value leaves the attribute off, meaning "follow the system".
  `DISPLAY_PREFERENCES` names the keys, attributes, and values in one place; the theme itself stays with next-themes' own script.
- `DisplaySettings` is the "Display settings" button that replaces fumadocs' theme switch in the sidebar footer and the mobile drawer.
  Marked `"use client"`.
  It opens a popover with three radio groups drawn as segmented controls: Theme (System, Light, Dark, through next-themes), Contrast (System, Standard, More), and Motion (System, Full, Reduced).
  Contrast and motion apply to `<html>` at once and are stored with `writeDisplayPreference`; System removes both the attribute and the stored value.
- `createDocsPage(source)` returns the catch-all route module: `{ Page, generateStaticParams, generateMetadata, dynamicParams }`.
  `Page` is an async server component; `dynamicParams` is `false` for a static export.
- `NotFoundDocsPage({ homeHref, imageSrc })` is the not-found page framed like a docs page: fumadocs' `DocsPage` container with no breadcrumb, table of contents, or footer around the `@coder/docs-ui` `NotFoundPage` body.
  Each app's `app/not-found.tsx` renders it inside its docs shell, so the exported `_not-found/index.html` and `404.html` keep the sidebar and the nav.
- `createDocsSearchRoute(source)` returns `{ GET, revalidate }` for the search route.
  `GET` is the static Orama index writer; `revalidate` is `false`.
- `DocsShell({ source, children, options?, sidebarBanner?, topBanner?, copyrightYear?, homeUrl?, sidebarFooter?, context?, providerOptions? })` composes `DocsProvider` around the Fumadocs `DocsLayout` (sidebar + nav) and renders the `@coder/docs-ui` `Copyright` notice in the sidebar footer.
  `sidebarBanner` fills the top of the sidebar, above the nav tree: the slot the version switcher goes in.
  `homeUrl` (for example `https://coder.com/`) adds a link back to the main site above the copyright notice, labelled with the URL's host and opening in the same tab; the footer slot renders in the desktop sidebar and the mobile drawer alike.
  It also leads the icon bar with Coder's shorthand mark linking to the same URL in the same tab (`homeLinkItem`), with the accessible name "Coder home".
  Unset, no link renders, which is what the offline export and a preview want; the header mark links to the docs home either way.
  The sidebar gets a slim copy of `source.pageTree` (`slimPageTree`): names, urls, and structure, without page descriptions, `$ref`, child `$id`s, or `undefined` fields, because the whole tree rides in every page's flight data.
  The page footer's previous and next links, which do show descriptions, are resolved on the server from the full tree instead (`pageNeighbours`).
  `sidebarFooter` adds content above the home link in the same footer; the public site puts its cookie preferences control there when `DOCS_ANALYTICS` is on.
  `providerOptions` is forwarded to `DocsProvider`'s `options`; refer to `DocsProvider` above.
  It does NOT render `<html>`/`<body>`.
  **`DocsShell` is Next.js-only**: it always renders fumadocs' Next `DocsLayout`, whose sidebar requires the Next `RootProvider`'s routing context.
  `providerOptions` is typed without `provider` (`DocsShellProviderOptions`), so passing one is a type error; a JS caller that does anyway gets a clear thrown error instead of a crash inside fumadocs' sidebar.
  A non-Next host renders `DocsProvider` directly (see below), not `DocsShell`.
- `createVersionedDocs({ versions, source, mode? })` returns the same route module shape as `createDocsPage`, but over N versions: it resolves the version prefix in the catch-all slug (the `latest` version at the site root, others under `versionUrlPrefix` from `@coder/docs-manifest`: `v2.38`, `@v2.38.1`, `@main`, or `@<id>` for a branch, a slashed branch id spanning segments), picks that version's source, and generates params across every version.
  `mode` is `"static"` (default; `dynamicParams: false`, every version prerendered) or `"server"` (`dynamicParams: true`, so on-demand refs like branch previews render on request).
  `trailingSlash` (default `true`, on both factories and both llms route factories) is the host's Next `trailingSlash` setting, which the page links the engine builds itself follow: a `renderBody` hook's `hrefFor` and the links in `llms.txt` and `llms-full.txt`.
- `createLlmsRoutes(source, options?)` returns the three route modules of the plain-text channel for a single-source site: `markdown` (a page's post-rendered Markdown twin, `{ GET, generateStaticParams }` for `app/llms.mdx/[...slug]/route.ts`), `index` (`llms.txt`), and `full` (`llms-full.txt`, both `{ GET }` for a static route).
  `options.basePath` is prefixed onto every URL these files carry, and `options.siteTitle` (default `"Coder documentation"`) heads the two index files.
- `createVersionedLlmsRoutes({ versions, source, ...options })` returns those three for the root-served `latest` version plus `versionedMarkdown`, `versionedIndex`, and `versionedFull` for every other version, which go in `app/[version]/…` route files: a version prefix comes first in the URL, so a router resolves the version from the leading segment.
  Each build emits only the versions whose pages it compiled, so a per-version build (one `next build` per version) stays correct; refer to the module docstring for the two filler paths `output: "export"` forces, since it refuses a dynamic route that generates nothing.
- The render functions behind those routes are pure and exported too: `renderPageMarkdown(page)`, `renderLlmsIndex({ title, description, pages, basePath?, trailingSlash? })`, and `renderLlmsFull(pages, basePath?, trailingSlash?)`, with `markdownTwinSlug`, `markdownTwinUrl`, `pageSlugFromTwin`, `llmsFileUrl`, and the two content-type constants.
  A page's twin is served at the page's own path with `.md` appended — `markdownTwinUrl` — and a version root's at `index.md`.
  The routes cannot generate it there, because a route segment cannot match on a file extension and the page catch-all resolves the same paths, so they write `MARKDOWN_DIR/<markdownTwinSlug>` (the extension is also what lets a static export write a twin for a page that also has children) and the consuming app's build relocates the files.
  Requires `postprocess: { includeProcessedMarkdown: true }` on the app's docs collection; without it the routes throw and name the option.
  A twin is the page's authored Markdown with the pipeline's source edits applied, so each gate marker is replaced by the MDX component tag the page compiles to (a premium block reaches a consumer as `<PremiumNote>…</PremiumNote>`), which keeps the labels those components carry rather than dropping them.
- `PageHeader({ description?, markdownUrl, options? })` is the row under the title that both page factories render: the description on the left and `PageActions` on the right, wrapping on a narrow viewport so the body starts higher than with a row of its own.
- `PageActions({ markdownUrl, options?, className? })` is that row's actions: fumadocs' Copy Markdown button and `ViewOptions`, the "Open in ..." dropdown.
  Both factories take `pageActions`: `false` drops the row, `{ viewOptions: false }` keeps Copy Markdown and drops the Open dropdown (an air-gapped export, where its links to internet assistants are useless).
  `ViewOptions` is ours rather than fumadocs' because fumadocs builds its assistant prompts from the router pathname, which omits a Next `basePath`; it reads `window.location` in the browser instead, through the pure `pageUrlFrom` and `viewOptionLinks` helpers exported beside it.
- Every page ends with Fumadocs' own "Edit on GitHub" link (the `editOnGithub` option of the `DocsPage` from `fumadocs-ui/page`), which opens the page's source file in a new tab.
  `editOnGithubFrom` builds its `{ owner, repo, sha, path }` from the page's `source_url` and `source_path` frontmatter, splitting the URL at the recorded path so a ref with a slash (`release/2.36`) stays whole, and always setting `sha` (Fumadocs links to `/blob/undefined/` without one).
  A release tag or a full commit sha is repointed at `main`, because GitHub cannot edit a file at either.
  A corpus synced without a source-link resolver has neither key and gets no link; both factories take `editLink: false` to leave it out regardless (the offline export does).
  Fumadocs' link does not announce that it opens a new tab; that is a known limitation of the built-in, not worked around here.
- `pageToc(toc, { maxDepth? })` is the filter both factories run the page's table of contents through before `DocsPage` renders it: the entries at or above `maxDepth` (default `DEFAULT_TOC_DEPTH`, 3), in their original order, so the "On this page" list shows h2 and h3 unless the page's `toc_depth` frontmatter (an integer from 2 to 6, which `coderPageSchema` enforces) raises the cap.
  The desktop list and the mobile popover read the same prop, so one filter covers both.
  It runs at render time rather than in the remark pipeline, so every heading keeps its id (a deep link to an h4 still lands) and the Markdown twins and `llms.txt` are untouched; an entry has to leave the data this way, since fumadocs draws the highlight as one path through every rendered entry and a CSS-hidden one bends it.
- The `open-graph` helpers are the pure string work behind a page's social card: `openGraphImageUrl(endpoint, parts)`, `sectionBadge(source, slugs)`, and `openGraphMetadata(options, page)`, which returns the `openGraph` and `twitter` fields of a Next `Metadata`.
  Both factories take `openGraph: { imageEndpoint, siteUrl?, header? }` and spread those fields into `generateMetadata`.
- The `seo` helpers are the search-engine side of a page's metadata: `seoMetadata(siteUrl, resolved)` returns `alternates.canonical`, the mainline (unprefixed) URL for the page's slug on every version, without a trailing slash (`canonicalUrl`; `og:url` takes the same form), plus `robots: { index: false, follow: true }` on every version that is not the root, and `withSeoMetadata(metadata, seo)` folds those into a factory's `generateMetadata` result without dropping the markdown-twin alternate.
  Without a `siteUrl` neither is emitted.
  The image is not generated here: `imageEndpoint` is a card-image generator (coder.com's `/api/dynamic-og`), and the helpers only build the query string that asks it for this page's card.
  Without the option a page emits no card tags at all, which is what an export whose readers cannot reach the generator wants; without `siteUrl` (the public origin plus base path) it emits no `og:url`, the one thing a static export cannot derive.
- The `version-routing` helpers are the pure URL logic behind the factory and the switcher: `resolveSlug`, `versionPrefix`, `versionHref`, `versionBaseUrl`, `versionStaticParams`, `switchHref`, `versionSwitcherOptions`, and `normalizeBasePath` (plus the `ResolvedSlug` type).
  Consumers use `versionBaseUrl` to load each version's source with the right `baseUrl`.
  `versionHref`, `switchHref`, and `versionSwitcherOptions` take an optional trailing `basePath` (default `""`, normalized via `normalizeBasePath`), prefixed onto every generated href, for a site mounted under a base path instead of the origin root.
  `basePath` prefixes only the version-switcher links, which are plain anchors; loader-generated links (the sidebar tree, breadcrumbs, prev/next) rely on the host's own base path handling (Next's `basePath` config), not this parameter.
  `normalizeBasePath(basePath)` collapses `undefined`/`""` to `""`, strips one trailing slash, and throws on a value that doesn't start with `/` or that contains `//`, `?`, or `#`.
- `DocsSource` (type) is `ReturnType`-compatible with Fumadocs' `loader()` output whose pages carry `body`, `toc`, and `full` (refer to Types below).

## Consumer glue

### `app/[[...slug]]/page.tsx`

```tsx
import { createDocsPage } from "@coder/docs-next";
import { source } from "@/lib/source";

const { Page, generateStaticParams, generateMetadata } = createDocsPage(source);

export default Page;
export { generateStaticParams, generateMetadata };
// Route-segment config must be statically analyzable under Turbopack, so the
// value is written out rather than re-exported; createDocsPage pins it false.
export const dynamicParams = false;
```

### `app/api/search/route.ts`

```tsx
import { createDocsSearchRoute } from "@coder/docs-next";
import { source } from "@/lib/source";

export const { GET, revalidate } = createDocsSearchRoute(source);
```

### `app/layout.tsx` (using `DocsShell`)

```tsx
import type { ReactNode } from "react";
import { DocsShell } from "@coder/docs-next";
import { source } from "@/lib/source";
import "./global.css";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <DocsShell source={source}>{children}</DocsShell>
      </body>
    </html>
  );
}
```

`DocsShell` accepts an `options` prop (`Partial<BaseLayoutProps>`) forwarded to `createBaseOptions`, so the nav can be customized per app.
The footer copyright year defaults to the build-time year (computed in the server component, so a static export bakes the year of the build); pass `copyrightYear` to pin it, as a frozen offline export does to keep its build year.

### `app/layout.tsx` (composing `DocsProvider` + `DocsLayout` directly)

Use this form when you need the layout tree between the provider and the content (extra chrome, a custom `DocsLayout` prop, etc.):

```tsx
import type { ReactNode } from "react";
import { DocsProvider, createBaseOptions } from "@coder/docs-next";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "@/lib/source";
import "./global.css";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <DocsProvider>
          <DocsLayout tree={source.pageTree} {...createBaseOptions()}>
            {children}
          </DocsLayout>
        </DocsProvider>
      </body>
    </html>
  );
}
```

### Non-Next host (custom provider)

`DocsShell` always renders fumadocs' Next `DocsLayout`, so it requires the Next `RootProvider` and cannot take `options.provider`.
A non-Next host (a Vite SPA, an in-product embed) uses `DocsProvider` directly instead, with its own layout and chrome in place of `DocsLayout`, and supplies `fumadocs-ui/provider/base` (or its own component) as `options.provider`:

```tsx
import type { ReactNode } from "react";
import { DocsProvider } from "@coder/docs-next";
import { RootProvider } from "fumadocs-ui/provider/base";

export function Shell({ children }: { children: ReactNode }) {
  return <DocsProvider options={{ provider: RootProvider }}>{children}</DocsProvider>;
}
```

The base `RootProvider` supplies search/theme context only; it does not supply `fumadocs-core`'s `FrameworkProvider` (routing hooks), unlike the Next `RootProvider`.
A host whose own layout uses framework-agnostic Fumadocs UI that needs routing (`Link`, `usePathname`, etc.) must wrap it in its own `FrameworkProvider` from `fumadocs-core/framework`, wired to its own router.

## Multi-version

To serve several versions from one app, build one `DocsSource` per version and pass the version list plus a source lookup to `createVersionedDocs`.
Each source must be loaded with `baseUrl` set to its version prefix (`versionBaseUrl`) so its page URLs and relative links carry the prefix.
The `latest` version renders at the site root; the others live under their version segment (`v2.38`, `@v2.38.1`, `@main`).

### `app/[[...slug]]/page.tsx` (multi-version)

```tsx
import { createVersionedDocs } from "@coder/docs-next";
import { versions, sourceFor } from "@/lib/versions";

const { Page, generateStaticParams, generateMetadata } = createVersionedDocs({
  versions,
  source: sourceFor,
});

export default Page;
export { generateStaticParams, generateMetadata };
// Statically analyzable segment config (refer to the single-version note):
// static mode pins false; use `export const dynamicParams = true` with
// mode: "server" for on-demand refs.
export const dynamicParams = false;
```

`sourceFor(versionId)` returns that version's `loader()` output (loaded with `baseUrl: versionBaseUrl(version)`), or `undefined` for an unknown id.
Pass `mode: "server"` for on-demand branch previews.

### Switcher in the sidebar

Resolve the switcher options in a server layout with `versionSwitcherOptions` and render the `@coder/docs-ui` `VersionSwitcher` in `DocsShell`'s `sidebarBanner` so it sits above the nav tree:

```tsx
import { DocsShell, resolveSlug, versionSwitcherOptions } from "@coder/docs-next";
import { VersionSwitcher } from "@coder/docs-ui";
import { versions, sourceFor } from "@/lib/versions";

const { slug } = await params;
const resolved = resolveSlug(versions, slug);
const options = versionSwitcherOptions(
  versions,
  resolved?.version.id ?? "",
  resolved?.slug ?? [],
  (version, pageSlug) => sourceFor(version.id)?.getPage(pageSlug) !== undefined,
);

<DocsShell source={source} sidebarBanner={<VersionSwitcher options={options} />}>
  {children}
</DocsShell>;
```

The sidebar nav tree comes from whichever `source` you give `DocsShell`.
The `hasSlug` callback keeps the reader on the same page across a switch (falling back to the target version's home), answered from the server-side sources so no per-version slug list reaches the client payload.

## Consumer contracts (owned by the app)

These stay in the consumer app; this package deliberately does not provide them:

- `source.config.ts`: the `fumadocs-mdx` config (`defineDocs` + `defineConfig` from `fumadocs-mdx/config`), including the Markdown/MDX plugin pipeline and the content directory (for example `content/docs`).
  Every `defineDocs` call must pass `docs: { schema: coderPageSchema }` (from `@coder/docs-transforms/mdx-config`), because fumadocs' default `pageSchema` silently drops frontmatter keys it does not declare and the sync's `premium_callout`, `experiments`, `source_url`, `source_path`, and `toc_depth` would be lost — leaving every premium block with the default callout copy, every experimental label showing a raw flag id, no "Edit on GitHub" link, and every page's TOC at the default depth.
  Refer to the `@coder/docs-transforms` README for the full recipe:

  ```ts
  import { coderPageSchema, createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
  import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";

  export const docs = defineDocs({ dir: "content/docs", docs: { schema: coderPageSchema } });
  export default defineConfig({
    mdxOptions: createCoderMdxOptions({
      renderContext,
      basePath: process.env.DOCS_BASE_PATH,
      replaceSource,
    }),
  });
  ```

  Pass `replaceSource` from the app's own `fumadocs-core`: the pipeline edits the Markdown twins and search records through it, and throws at build time when `fumadocs-mdx` runs against another fumadocs-core copy and none was passed, because that copy would silently drop the edits that keep hidden Experimental text out of search.
  Pass `basePath` (normalized, as `normalizeBasePath` returns it) when the site is served under a base path, so the links in each Markdown twin carry it.

- The `fumadocs-mdx` generated source (the `.source` output) and a `src/lib/source.ts` that calls `loader()`, for example:

  ```tsx
  import { docs } from "@/.source/server";
  import { loader } from "fumadocs-core/source";

  export const source = loader({ baseUrl: "/", source: docs.toFumadocsSource() });
  ```

- `next.config` wires the Fumadocs MDX plugin and the export settings:

  ```js
  import { createMDX } from "fumadocs-mdx/next";

  const withMDX = createMDX();

  export default withMDX({
    // A static, serverless bundle: no live search route, no ISR.
    output: process.env.NODE_ENV === "production" ? "export" : undefined,
    trailingSlash: true,
    images: { unoptimized: true },
  });
  ```

  `createDocsSearchRoute` returns `revalidate: false` and `createDocsPage` returns `dynamicParams: false` so both routes stay static under `output: export`.

- The content directory itself (for example `content/docs`), synced from the docs corpus.
- `app/global.css`, which imports Tailwind, the Fumadocs preset, and the Coder theme (the theme must come after the preset so its brand overrides win):

  ```css
  @import "tailwindcss";
  @import "fumadocs-ui/css/neutral.css";
  @import "fumadocs-ui/css/preset.css";
  @import "@coder/docs-theme";
  ```

## Untrusted content

The docs corpus is untrusted; the authoritative rules live under "Security: the corpus is untrusted" in `@coder/docs-transforms`.
The page routes here render only the sanitized MDX body plus plain-text title/description/TOC, and the search route emits a text-only index.
Any new route or component that turns corpus content into HTML must keep that invariant: sanitize through the docs-transforms pipeline, or emit plain text.

## Types

`DocsSource` is the Fumadocs `loader()` output.
The page route reads `page.data.body` (the MDX component), `page.data.toc`, `page.data.full`, and the optional `page.data.toc_depth`, so `DocsSource` is defined over a config whose page data (`DocsPageData`) extends Fumadocs' base `PageData` with those fields.
A consumer's `fumadocs-mdx` loader produces a superset of that page data, so its output is assignable to `DocsSource` and can be passed to every building block.

## Develop

```sh
pnpm --filter @coder/docs-next build      # tsc -> dist/
pnpm --filter @coder/docs-next typecheck  # tsc --noEmit
pnpm --filter @coder/docs-next test       # node --test via tsx
```

[^origin]: These building blocks were originally ported from an internal prototype and re-typed as a standalone library.
