# Hybrid documentation search

The public docs site's existing Fumadocs search dialog uses this package for
**75% vector / 25% keyword** ranking. The existing `api/search` export is still
the source of truth and remains usable as the keyword fallback. The offline
docs app keeps its existing search implementation.

`apps/docs/scripts/build-versions.mjs` invokes `buildSemanticSearch()` once,
after all version passes have been stitched. It embeds the exact final
`out/api/search` export and writes static assets to
`out/api/search-semantic/`. The single-version publisher runs the same step;
archive layout places the baseline and semantic files under that version's
asset prefix together.

The browser lazily loads a module worker, pinned local model, metadata, and
float32 vectors. Query embedding and vector scanning run off the UI thread.
There is no vector service, API key, or remote query request. The normal dialog
can show keyword results while the semantic runtime loads, and retains keyword
search if model loading or WebAssembly is unavailable.

Results retain the docs hierarchy: each ranked page shows its navigation
breadcrumbs, followed by indented heading and snippet matches using the native
Fumadocs tree styling. Page rows open the page; heading and snippet rows open
their matching anchors. Semantic matches lead each group, followed by distinct
keyword matches (up to eight children per page). The keyword fallback retains
the same page/heading/text structure, and all labels render as inert text.

## Reproduce the actual site

From the repository root, using Node 22 and pnpm 10:

```sh
pnpm install --frozen-lockfile
DOCS_BASE_PATH=/beta-docs pnpm turbo run build --filter=@coder/docs-site
```

That command builds the repository's default fixture corpus. To use the same
upstream content as the deployed preview:

```sh
DOCS_REPO=https://github.com/coder/coder DOCS_BASE_PATH=/beta-docs \
pnpm turbo run build --filter=@coder/docs-site
```

Serve `apps/docs/out` through a static server that maps the configured
`/beta-docs` base path to the export root. The site's existing search button
and keyboard shortcut open the integrated hybrid search dialog. A plain
`next dev` does not produce the final static search files; use an export to
exercise the complete build-time flow.

The local preview command applies the repository's actual CSP and MIME types:

```sh
DOCS_BASE_PATH=/beta-docs pnpm --filter @coder/docs-site preview
```

It binds to `http://127.0.0.1:4174/beta-docs/`. Set the same `DOCS_BASE_PATH`
during build and preview (omit it for a root-path build). To reproduce the
451-page `main` corpus used in the integration evaluation, prepare a separate
sparse checkout at the measured content commit, then build one version:

```sh
git clone --filter=blob:none --no-checkout https://github.com/coder/coder .cache/coder-content
git -C .cache/coder-content sparse-checkout set docs
git -C .cache/coder-content checkout d2a7454d79ee727fc0b1df034f55b55fd8c22bb9
```

The clone command is a one-time setup; the existing local workspace already
contains this checkout. The model downloads automatically on the first build:

```sh
DOCS_ROOT="$PWD/.cache/coder-content/docs" \
DOCS_VERSION_ID=main DOCS_VERSION_REF=main DOCS_VERSION_ROOT=1 \
DOCS_BASE_PATH=/beta-docs \
DOCS_SOURCE_REPO=https://github.com/coder/coder \
pnpm turbo run build --filter=@coder/docs-site
```

For an existing static export, rebuild just the semantic assets:

```sh
pnpm --filter @coder/docs-search build
node packages/docs-search/scripts/build.mjs apps/docs/out/api/search apps/docs/out/api/search-semantic
```

The first run downloads the pinned model files from Hugging Face (about 23 MB
for the quantized model, plus tokenizer files). Later runs reuse model files
and cached embeddings. Cache keys cover the model revision, quantization,
pooling, normalization, and exact chunk text; only changed chunks are embedded.
Preserve `packages/docs-search/.cache` between CI builds, or point
`DOCS_SEARCH_CACHE_DIR` at a persistent directory. These generated files are
not committed.

For a build with no model download, set `DOCS_SEARCH_MODEL_DIR` to a directory
containing:

```text
751bff37182d3f1213fa05d7196b954e230abad9/
  Xenova/all-MiniLM-L6-v2/
    config.json
    tokenizer.json
    tokenizer_config.json
    special_tokens_map.json
    vocab.txt
    onnx/model_quantized.onnx
```

All six files are checked against committed SHA-256 hashes before they are
loaded. `DOCS_SEARCH_MODEL_DIR` is read-only; missing or changed files fail the
build. The prototype's `examples/semantic-search/public/models` has this
layout and can seed a local run, but production build code does not depend on
anything under `examples/`.

Set `DOCS_SEMANTIC_SEARCH=0` during the site build to explicitly opt out and
retain keyword-only search. Hybrid search is enabled by default.

## Short queries and artifacts

Section embeddings put the page title and heading before breadcrumb context.
Chunks use at most 240 tokens with 32-token overlap, below the model's
256-token limit. Titles/anchors are preserved, and code identifiers keep their
underscores. The same pinned `Xenova/all-MiniLM-L6-v2` q8 model and normalized
mean pooling are used for corpus and query vectors. The model is Apache-2.0;
Transformers.js and ONNX Runtime are open source and run locally.

Ranking uses fixed weighted reciprocal-rank fusion:
`score = 0.75 / (60 + vectorRank) + 0.25 / (60 + keywordRank)`.
A missing candidate contributes zero for that branch. This gives vector
ranking three times the weight of keyword ranking without mixing raw cosine
similarity with BM25 scores. The weights are defined in `src/config.ts` and
tested exactly. The dialog debounces input by 100 ms and invalidates stale
query results immediately.

The independently selected short-query set is at
`examples/semantic-search/short-queries.json`; queries are one to three words.
On the actual 451-page site build with the production chunker, expected-page
Hit@5 was **30/36 hybrid versus 22/36 keyword** (24 short topics, 12 exact
terms). All 12 exact targets were in hybrid's top five. Vectors alone scored
30/36; weighted fusion still has misses such as "login expires" and "shell
customization". Four unrelated queries are tracked separately: vectors can
return nearby documents for unrelated input, so similarity is not confidence.
These small synthetic results are a regression check, not a traffic-wide
quality estimate.

Firefox 155 reproduced the same 30/36 result using the built production
worker. On this Apple M5, warm worker queries took 10 ms median and 15 ms at
the 95th percentile; the dialog adds a 100 ms debounce. Initialization took
572 ms with localhost/cached assets, which does not measure an internet cold
download. The active worker, tokenizer, model, runtime, chunks, and vectors
add about 62 MB before HTTP compression, alongside the existing 40 MB keyword
export. They load on first search opening, and immutable URLs support caching.
The query-time compute is small; initial transfer cost remains the main
deployment tradeoff. See the [review brief](../../deliverables/hybrid-search-integration.md)
for browser evidence and the current handoff.

Run the same frozen labels against a rebuilt export:

```sh
node examples/semantic-search/scripts/evaluate-production.mjs \
  apps/docs/out/api/search apps/docs/out/api/search-semantic actual-site-short-query-evaluation
```

The evaluator uses the comparison example's Node dependencies and local model;
run `npm ci && npm run setup` in `examples/semantic-search` once beforehand.
The production site build itself has no dependency on that example.

`manifest.json` contains the source export's SHA-256, model revision,
dimensions, and relative URLs for chunks, vectors, worker, model base, and
WebAssembly base. Files live beneath `immutable/<sha256>/`; a manifest is
written only after all files exist. No timestamps enter artifact hashes, so
unchanged inputs produce unchanged URLs. Float32 vectors are encoded
little-endian. The build never rewrites the original `api/search` bytes.

The small current corpus uses an exact vector scan. This avoids a separate
database or an approximate-nearest-neighbor dependency, and is appropriate
for documentation-scale indexes. Revisit that choice if the corpus grows
enough that measured worker latency becomes a problem.

## Hosting and trust boundaries

Model, runtime, worker, and search data are served from the site's own origin.
The Vercel export headers and archive router allow `'wasm-unsafe-eval'` for
WebAssembly compilation; they do not enable JavaScript `'unsafe-eval'`.
WebAssembly files use `application/wasm`, and module runtime files use
`text/javascript`. Immutable files cache for one year; the manifest is
revalidated after a minute so a republish can select new assets.

The public `coder.com/beta-docs` proxy may add its own CSP. Its configuration
is outside this repository: that proxy must also permit `'wasm-unsafe-eval'`
in `script-src`, and preserve same-origin worker/model/runtime requests and
the WebAssembly MIME type. If it sets a separate `worker-src`, it must allow
`'self'`. A stricter upstream CSP can otherwise leave the deployed site on
its keyword fallback despite these repository headers.

Corpus text is read from the Fumadocs JSON export and written only to JSON and
numeric vectors. It is never bundled into executable JavaScript or treated
as HTML. The worker bundle comes from trusted engine source, and model files
come from a fixed revision with verified hashes. Search URLs must remain
relative to the same origin. The existing corpus security and publishing
boundaries remain applicable.

## Checks

```sh
pnpm --filter @coder/docs-search build
pnpm --filter @coder/docs-search test
pnpm --filter @coder/docs-site test
pnpm --filter @coder/docs-router test
```

Tests cover chunk boundaries, code identifiers, rejection of external search
URLs and changed model files, version asset layout, CSP, MIME types, and
mutable versus immutable archive caching. The package's ranking and client
tests cover the retrieval and browser integration separately.
