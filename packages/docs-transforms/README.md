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

## Develop

```sh
pnpm --filter @coder/docs-transforms build      # tsc -> dist/
pnpm --filter @coder/docs-transforms typecheck  # tsc --noEmit
pnpm --filter @coder/docs-transforms test       # node --test via tsx
```
