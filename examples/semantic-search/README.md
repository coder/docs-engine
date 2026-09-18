# Local hybrid search for Coder docs

Build documentation embeddings once, then combine keyword and semantic results in the browser. This standalone prototype uses the same captured content as the live site, local MiniLM embeddings, and the ZBSearch engine already used by Fumadocs. No API keys, hosted database, or generated answers.

The actual docs site now integrates hybrid search into its existing dialog.
Start with the [integration guide](../../packages/docs-search/README.md) for the
current implementation and the native-site preview on port 4174. This directory
retains the earlier comparison prototype and evaluation tools; the original
[proposal](PROPOSAL.md) and ZIP describe that earlier prototype.

## Try the demo on this Mac

The demo is served at **http://127.0.0.1:4173/**. Click **Enable semantic search**, then try the Claude Code or AI-spending examples. The three columns compare current keyword results, vectors alone, and the proposed hybrid results. The model loads on demand; the status bar separates initialization, query embedding, and retrieval timing.

[View a screenshot of the comparison](results/hybrid-demo.png).

If the server is stopped:

```sh
cd /Users/cedric/workspace/docs-engine-semantic-search/examples/semantic-search
npm run preview
```

## Reproduce from the shareable archive

Requires Node 22 or newer and npm. Tested here on Node 26.8.2, macOS arm64, Apple M5, and Firefox 155. No GPU, Docker, Python, or Ollama is required.

Unzip `docs-semantic-search-prototype.zip`, enter its `semantic-search` directory, and run:

```sh
npm ci
npm run setup
npm run index
npm test
npm run evaluate
npm run build
npm run preview
```

Open **http://127.0.0.1:4173/**. The server binds only to your machine. Stop it with Ctrl+C.

The initial installation and setup need internet access for npm packages and the pinned public model. The archive includes a compressed copy of the public search export used in the report; setup expands it, so the comparison uses the same 447 pages even if the live site changes. The archive excludes installed dependencies, model binaries, and generated vector files, which the commands reproduce. Full results and the independent query labels are included.

When working from this repository copy instead of the archive, setup retains an existing `public/data/baseline.json`; if no cached export or bundled snapshot exists, it downloads the live export. To deliberately refresh the corpus:

```sh
npm run setup -- --refresh-source
npm run index
npm run evaluate
npm run build
```

Refresh changes the data under evaluation. The source hash in `results/evaluation.json` identifies which corpus was measured. For an existing local static docs build:

```sh
npm run setup -- --source /absolute/path/to/docs/out/api/search
npm run index
npm run build
```

After setup, indexing uses only local files. After `npm run build`, the `dist/` directory is a static website with the model, tokenizer, runtime, and indexes included. It can be served on a disconnected machine by an HTTP server; opening `index.html` with `file://` will not support module workers. Results deliberately link to the live Coder docs, so following those links still requires internet. Production offline integration should use the offline host's document URLs instead.

`npm run dev` starts a development server with hot reload. The documented `build` + `preview` path verifies the static artifact, which is closer to docs-engine's deployment.

## Measured results

| Independent 20-query sample | Current keywords | Hybrid |
| --- | ---: | ---: |
| Expected page in top five | 14/20 | 17/20 |
| Paraphrases | 4/10 | 7/10 |
| Exact titles/identifiers | 10/10 | 10/10 |

Initial embedding build: **43.48 seconds**. Cached rebuild with zero new embeddings: **1.71 seconds**. The 7,670 chunk vectors occupy 11.78 MB as float32 values. These timings exclude npm/model downloads and the Next.js site build.

Firefox WASM testing of all 20 queries matched the Node evaluation's top-five outcomes: query embeddings took **3–14 ms**, with vector lookup and fusion **1–4 ms**, once loaded. The recorded **0.57-second initialization** used locally served/cached assets; it is not an internet cold-download benchmark. Slower devices have not been benchmarked. Weights alone are 22.97 MB, and the active WASM runtime adds about 21.6 MB before compression.

This is a small synthetic evaluation, not a production quality claim. Three exact targets moved down while staying in the top five, and some paraphrases still miss. [PROPOSAL.md](PROPOSAL.md) retains these regressions and the production integration work.

## Files and reproducibility

| File | Purpose |
| --- | --- |
| `scripts/setup.mjs` | Download a pinned model, copy local WASM assets, capture/reuse source |
| `scripts/build-index.mjs` | Section/token chunking, cached embeddings, binary vectors and manifest |
| `src/search.mjs` | Current Fumadocs keyword behavior, ZBSearch vectors, page-level rank fusion |
| `src/worker.mjs` | Browser worker, lazy local model, stale-query handling and keyword fallback |
| `src/main.mjs` | Comparison UI; snippets inserted as plain text |
| `evaluation-queries.json` | Independently chosen source-grounded labels, before retrieval |
| `results/evaluation.json` | Full Node ranking, timing, corpus hash and initial-build report |
| `results/browser-evaluation.json` | Same-query Firefox WASM outcomes and timings |
| `results/baseline-parity.json` | Independent full page-order parity check against Fumadocs 16.15.11 |
| `results/cached-build.json` | Zero-new-embedding rebuild and unchanged artifact hashes |
| `results/reproduction.json` | Fresh-directory install, setup, index, tests, evaluation, and static build |
| `results/static-smoke.json` | Static-browser operation, local-only requests, and narrow layout check |

`package-lock.json` pins dependencies. The model revision is `751bff37182d3f1213fa05d7196b954e230abad9`; both document and query encoders use q8, mean pooling, L2 normalization, and 384 dimensions. Model URLs include that revision. `public/data/manifest.json` records the model, source and artifact hashes. The build cache key covers model revision, dtype, pooling, normalization, preprocessing version, and exact embedding text. Delete `.cache/embeddings.json` to force re-embedding; routine rebuilds retain it.

The snapshot SHA-256 is `e218d06edfa0beea48b1bc767865364246eae15f911529485096521176aa7b6a`. CPU implementations or dependency/platform differences can introduce small floating-point variation; compare retrieval behavior as well as hashes across machines.

## Boundaries of this prototype

- Production app packages and the live site are unchanged. Follow the integration steps in the proposal for the Fumadocs dialog, version routing, offline URLs, immutable assets, and WASM-compatible CSP.
- The current export omits some code examples. Embeddings cannot recover missing configuration identifiers; code extraction is separate follow-up work.
- Semantic excerpts are decoded from the uncased model tokenizer. Production should preserve original display text alongside model input.
- The model always offers nearby documents for an unrelated query. Similarity is not confidence, and no abstention threshold was calibrated on this small set.
- The demo retains the entire original keyword export for a fair baseline. Adding semantics increases asset bytes and memory. Exact vector comparison is efficient at this size; a vector service is an option if measured device limits warrant it.

## Open source components

ZBSearch, Transformers.js, and the MiniLM model are Apache-2.0; ONNX Runtime and Vite are MIT. See [THIRD_PARTY.md](THIRD_PARTY.md) for source and license links. The upstream docs-engine repository currently labels its own packages `UNLICENSED` while its license is being finalized; this prototype does not change upstream licensing.
