# @coder/docs-site

The public docs site preview: a multi-version Next.js static export consuming the `@coder/*` engine packages end to end (DOCS-789).
The `latest` (mainline) release serves at the site root and every other version lives under an `@<id>` prefix, with the version switcher in the sidebar.

## How it builds

`pnpm build` runs three steps (under turbo, `sync` is its own task that runs first).

1. `scripts/sync-docs.mjs` loads every version in `lib/versions.ts` from one cached git clone and materializes each with `syncDocSource` into `content/<id>` (links prefixed by `versionBaseUrl`), sharing one `public/` for images; then `fumadocs-mdx` generates `.source/`.
   It also writes `.generated/slug-manifest.json`, every version's page routes, which `lib/sources.ts` uses to resolve same-page version-switch targets.
2. `scripts/build-versions.mjs` runs `next build` once per version with every other version's `content/<id>` and `public/` moved aside, so each pass compiles one version's content and exports only its pages (the root for `latest`, `@<id>/…` otherwise).
   One version at a time peaks near 6 GB; the monolithic build of all versions needs more than 8 GB and is OOM-killed on a standard Vercel machine.
3. The first pass (in latest-last order) is renamed directly into `out/` and the remaining passes are overlaid onto it, so the root files every pass emits (`404.html`, the search index) ship from the latest version, and `public/` is copied in once.

`pnpm test:e2e` builds the offline fixture both ways and asserts the stitched site matches the monolithic export.

Vercel skips a build via `ignoreCommand` in `vercel.json` when nothing under `apps/docs`, `packages`, or the root workspace files changed.

## Choosing the corpus

| Environment | Corpus |
| ----------- | ---------------------------------------------------------------------------------- |
| `DOCS_REPO` | A git URL or path; a local coder/coder clone is fastest.                            |
| unset       | A generated three-ref fixture git repo, so CI and fresh clones build offline.       |

```sh
DOCS_REPO=~/git/coder/coder pnpm build   # the real corpus, six versions
pnpm build                               # the fixture (offline, what CI runs)
```

The version list is deploy config in `lib/versions.ts`, the sanctioned override path until coder/coder ships `docs/versions.json` (refer to DOCS-773).
Adding a version means one entry there plus a collection slot in `source.config.ts`.
A Vercel preview deployment (`VERCEL_ENV=preview`) builds only the latest release and `main`; production and local builds keep the full list (refer to DOCS-856).

## Strictness

The living refs (the latest release and the development branch) sync strict: any content defect fails the build.
Historical releases cannot be patched, so they sync leniently, with every defect printed in the build log (refer to DOCS-776; v2.36.4 carries one dead style-guide link, for example).

## Known preview limitations

Each of these is an open decision with its own ticket.

- Search indexes the latest version only (DOCS-772).
- Images share one `public/` root, so the last-synced version wins a path collision (DOCS-771).
- No cross-version redirect fallback when a page moves between versions (DOCS-740).
