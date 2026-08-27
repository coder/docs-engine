# @coder/docs-transforms

The pure logic behind the Coder docs sync: the part that turns the `docs/`
corpus and its `manifest.json` into a Fumadocs content tree, plus the
remark/rehype plugins that reshape the parsed content.

- `transform` holds the pure string transforms. A single fence- and
  blockquote-aware line scanner backs every prose pass, so link rewriting,
  comment stripping, and the `.mdx`-forward escapes all skip fenced and inline
  code. It also extracts frontmatter and the page title and rewrites inter-doc
  links and images.
- `routes` maps docs-relative markdown paths plus the manifest into output
  routes, an ordering model, and per-directory `meta.json` page lists. It
  surfaces slug collisions and unbacked manifest routes for the caller to fail
  on rather than silently dropping or misordering a page.
- `mdx-plugins` holds the remark/rehype plugins: GitHub callouts, `<details>`
  accordions, Coder tab blocks, and step-heading TOC numbering.

Everything here is pure and side-effect-free (no filesystem or network access),
so the behavior can be pinned by unit tests without running the full sync.

## `coderMdxOptions` (`@coder/docs-transforms/mdx-config`)

The `mdx-config` subpath is an opt-in export that composes the plugins above
into the full `fumadocs-mdx` pipeline the Coder docs corpus needs, so a
consumer's `source.config.ts` only has to spread it into `defineConfig`:

```ts
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";

export const docs = defineDocs({ dir: "content/docs" });
export default defineConfig({ mdxOptions: coderMdxOptions });
```

`coderMdxOptions` is typed as `DefaultMDXOptions` from `fumadocs-mdx/config`, so
the spread is guaranteed assignable. The pipeline prepends the Coder remark
stack (GitHub callouts, Coder tabs, `<details>` accordions) and
`fumadocs-core`'s `remarkSteps`, preserves raw HTML via `rehype-raw` (with MDX
passthrough) and restores step TOC numbers, disables image optimization, and
sets a Shiki fallback language for the corpus's unbundled code fences.

It lives on a subpath rather than in the package barrel so the base package
stays plugin-only: `fumadocs-mdx` is a peer dependency, pulled in only by
consumers that run a Fumadocs MDX build. `rehype-raw` is a runtime dependency;
the `fumadocs-mdx/config` import is type-only and erased at build.

## Develop

```sh
pnpm --filter @coder/docs-transforms build      # tsc -> dist/
pnpm --filter @coder/docs-transforms typecheck  # tsc --noEmit
pnpm --filter @coder/docs-transforms test       # node --test via tsx
```
