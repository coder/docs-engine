# @coder/docs-next

Framework-agnostic building blocks for a Fumadocs App Router docs site, ported
from the offlinedocs prototype and re-typed as a library. Each export is a small
factory or component you wire into your own Next.js `app/` directory; the package
never owns `<html>`/`<body>`, `next.config`, `source.config.ts`, or the content
pipeline, so the consumer app stays in control of the build.

All building blocks take a `source`: the object returned by Fumadocs'
`loader()`, typed here as `DocsSource`.

## Exports

- `DocsProvider` wraps the app in the Fumadocs `RootProvider` configured for
  static (client-side, offline) search. Marked `"use client"`.
- `createBaseOptions(overrides?)` returns the Fumadocs `BaseLayoutProps` for the
  nav: the Coder brand mark, the "Coder Docs" title, and the `coder/coder`
  GitHub link. Any top-level key in `overrides` wins over the defaults.
- `baseOptions()` is `createBaseOptions()` with no overrides.
- `createDocsPage(source)` returns the catch-all route module:
  `{ Page, generateStaticParams, generateMetadata, dynamicParams }`. `Page` is
  an async server component; `dynamicParams` is `false` for a static export.
- `createDocsSearchRoute(source)` returns `{ GET, revalidate }` for the search
  route. `GET` is the static Orama index writer; `revalidate` is `false`.
- `DocsShell({ source, children, options?, copyrightYear? })` composes
  `DocsProvider` around the Fumadocs `DocsLayout` (sidebar + nav) and renders the
  `@coder/docs-ui` `Copyright` notice in the sidebar footer. It does NOT render
  `<html>`/`<body>`.
- `DocsSource` (type) is `ReturnType`-compatible with Fumadocs' `loader()`
  output whose pages carry `body`, `toc`, and `full` (see Types below).

## Consumer glue

### `app/[[...slug]]/page.tsx`

```ts
import { createDocsPage } from "@coder/docs-next";
import { source } from "@/lib/source";

const { Page, generateStaticParams, generateMetadata, dynamicParams } =
  createDocsPage(source);

export default Page;
export { generateStaticParams, generateMetadata, dynamicParams };
```

### `app/api/search/route.ts`

```ts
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

`DocsShell` accepts an `options` prop (`Partial<BaseLayoutProps>`) forwarded to
`createBaseOptions`, so the nav can be customized per app. The footer copyright
year defaults to the build-time year (computed in the server component, so a
static export bakes the year of the build); pass `copyrightYear` to pin it, as a
frozen offline export does to keep its build year.

### `app/layout.tsx` (composing `DocsProvider` + `DocsLayout` directly)

Use this form when you need the layout tree between the provider and the content
(extra chrome, a custom `DocsLayout` prop, etc.):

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

## Consumer contracts (owned by the app)

These stay in the consumer app; this package deliberately does not provide them:

- `source.config.ts`: the `fumadocs-mdx` config (`defineDocs` + `defineConfig`
  from `fumadocs-mdx/config`), including the Markdown/MDX plugin pipeline and the
  content directory (for example `content/docs`).
- The `fumadocs-mdx` generated source (the `.source` output) and a
  `src/lib/source.ts` that calls `loader()`, for example:

  ```ts
  import { docs } from "@/.source";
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

  `createDocsSearchRoute` returns `revalidate: false` and `createDocsPage`
  returns `dynamicParams: false` so both routes stay static under
  `output: export`.

- The content directory itself (for example `content/docs`), synced from the
  docs corpus.
- `app/global.css`, which imports Tailwind, the Fumadocs preset, and the Coder
  theme (the theme must come after the preset so its brand overrides win):

  ```css
  @import "tailwindcss";
  @import "fumadocs-ui/css/neutral.css";
  @import "fumadocs-ui/css/preset.css";
  @import "@coder/docs-theme";
  ```

## Types

`DocsSource` is the Fumadocs `loader()` output. The page route reads
`page.data.body` (the MDX component), `page.data.toc`, and `page.data.full`, so
`DocsSource` is defined over a config whose page data (`DocsPageData`) extends
Fumadocs' base `PageData` with those fields. A consumer's `fumadocs-mdx` loader
produces a superset of that page data, so its output is assignable to
`DocsSource` and can be passed to every building block.

## Develop

```sh
pnpm --filter @coder/docs-next build      # tsc -> dist/
pnpm --filter @coder/docs-next typecheck  # tsc --noEmit
pnpm --filter @coder/docs-next test       # node --test via tsx
```
