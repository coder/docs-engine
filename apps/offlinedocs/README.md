# @coder/offlinedocs

The offline docs app: a Next.js app that consumes the `@coder/*` engine packages end to end and builds a static export (DOCS-788).
It renders exactly one version from a local tree or a single ref, which is the offline-export target's shape; the multi-version public site is its own app.

## How it builds

`pnpm build` runs two steps.

1. `scripts/sync-docs.mjs` loads the corpus through a `@coder/docs-sources` provider and materializes it with `@coder/docs-build`'s `syncDocSource` into `content/docs` and `public/`, then `fumadocs-mdx` generates `.source/`.
2. `next build` compiles the synced tree with `coderMdxOptions` (the sanitizer included) and exports the static site to `out/`.

## Choosing the corpus

The sync picks its corpus from the environment, in order.

| Environment | Corpus |
| ----------- | ------------------------------------------------------------------------- |
| `DOCS_ROOT` | A docs tree on disk, for local dev against a coder/coder checkout.         |
| `DOCS_REPO` | A git URL or path, cloned into `.cache/docs-clone` at `DOCS_REF` (`main`). |
| neither     | The committed fixture corpus under `fixtures/docs`, used by CI.            |

```sh
DOCS_ROOT=~/git/coder/coder/docs pnpm build   # the real corpus
pnpm build                                    # the fixture (offline, what CI runs)
```

The `DOCS_REPO` path uses an explicit `main` ref for now; it switches to `createGitRefsProviderFromContent` once coder/coder ships `docs/versions.json` (refer to DOCS-773).

## Parity

`node scripts/parity-crawl.mjs` compares every exported page's first `<h1>` against production `coder.com/docs` and reports the deltas.
Run it after a real-corpus build.

## Conditional content

`DocsShell` renders with the fail-closed default context, so `data-cond`/`data-feature` gated corpus content ships hidden.
The in-product embed will pass a live context fetcher instead (refer to DOCS-770).

## Pull request previews

`pnpm build:output` lays a finished export out as a Vercel Build Output API directory (`.vercel/output/`): `out/` becomes `static/`, and `config.json` carries the security headers from `vercel.json`, directory-index resolution and the trailing-slash redirect after a filesystem miss, and the exported 404 page.
`vercel deploy --prebuilt` uploads that directory as-is, so a preview never depends on the Vercel project's build settings.

The workflow `.github/workflows/docs-pr-preview.yml` builds one commit of a content repository's `docs/` this way and deploys it to the `coder-docs-pr-preview` project.
coder/coder calls it on pull requests; run it by hand from the Actions tab with a coder/coder commit SHA to test the pipeline.
The job is bound to the `docs-preview` environment, so it waits for a required reviewer and the Vercel secrets are only available once approved.
