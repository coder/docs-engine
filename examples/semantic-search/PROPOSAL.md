# Build-time semantic search for Coder docs

**Proposal for Nick Vigilante · 17 September 2026**

Add semantic search by computing documentation embeddings when the site builds, then searching those vectors in the browser. Keep the existing keyword search and combine both rankings. This fits docs-engine’s static deployment and offline exports, adds no search service to operate, and helps readers find pages when their question uses different words from the documentation.

An isolated, reproducible prototype is implemented in this directory. On the same 447-page corpus, it finds a labeled relevant page in the first five results for **17 of 20 evaluation queries**, compared with **14 of 20** for the existing keyword approach. The results support a small integration, with further work on exact-match ranking and browser startup cost. Production search, deployment configuration, and the live site have not been changed.

[Local reproduction instructions](README.md) · [Comparison screenshot](results/hybrid-demo.png) · [Clean rebuild verification](results/reproduction.json)

## What changes for readers

A reader asking “How can I stop each developer’s AI requests after they’ve spent their monthly allowance?” gets **AI Governance Cost Control** first in semantic and hybrid search. The keyword comparison does not return that labeled page. The query about routing Claude Code through the company’s Coder gateway moves its expected page from second to first.

Results remain links and excerpts from the docs. This proposal does not generate LLM answers or add a SaaS dependency, database service, or per-query API bill. Queries are embedded locally in the browser; after the required assets are available, retrieval needs no external requests.

## Smallest useful architecture

The current engine already does the expensive keyword indexing at build time: [`createDocsSearchRoute`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/packages/docs-next/src/search.ts#L152) exports a static Fumadocs index, and [`DocsProvider`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/packages/docs-next/src/provider.tsx#L59) queries it in the browser. Although the architecture documentation calls this Orama, the pinned Fumadocs version uses **ZBSearch 4.0.0**, which already supports vector search.

```text
Site build: sanitized search records → section chunks → embeddings → static files
Browser:   question → local query embedding → vector similarity ranking
           keyword ranking + vector ranking → merged documentation results
```

The prototype uses these open source components:

| Component | Role | License |
| --- | --- | --- |
| [ZBSearch 4.0.0](https://github.com/micheleriva/zbsearch) | Existing keyword engine plus exact vector search | Apache-2.0 |
| [Transformers.js 3.8.1](https://github.com/huggingface/transformers.js) | Embeddings in Node during builds and in a browser worker | Apache-2.0 |
| [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) | Small, quantized English embedding model | Apache-2.0 |

The model is pinned to revision `751bff37182d3f1213fa05d7196b954e230abad9`, with q8 weights, mean pooling, and normalized 384-dimensional vectors. Documents and queries use the same configuration. Chunks follow page sections, include title/breadcrumb context, target a 240-token budget, and overlap by 32 tokens. A token-count check prevents silently losing the end of a chunk.

At this size, an exact scan is sufficient: 7,670 chunks × 384 dimensions is about 2.95 million vector components per query. ZBSearch computes normalized dot products. There is no approximate-nearest-neighbor index to tune or remote vector store to maintain. The prototype groups results by page and merges keyword and semantic ranks using reciprocal rank fusion, so one long page cannot occupy every result slot.

The build cache keys embeddings by content and model/preprocessing configuration. Unchanged text reuses its vectors; changed text is embedded again. New reader questions still require one small embedding computation at runtime—precomputing the corpus does not remove that step.

## What the evaluation shows

The [saved evaluation](results/evaluation.json) compares all three methods on one frozen export: **447 pages, 51,674 original search records, and 7,670 section chunks**. Its source SHA-256 is `e218d06edfa0beea48b1bc767865364246eae15f911529485096521176aa7b6a`. The engine reviewed is commit [`57a7743`](https://github.com/coder/docs-engine/tree/57a7743407a3d28a322d4d2e337a15dad528d9f4).

The 20 [evaluation queries](evaluation-queries.json) and expected pages were chosen independently, from the source material, before retrieval: ten paraphrases and ten exact terms/titles. These are synthetic examples with incomplete relevance labels, not a sample of production query traffic or proof of a general improvement.

| Metric | Keyword | Semantic | Hybrid |
| --- | ---: | ---: | ---: |
| All queries: relevant page in top five | 14/20 | 16/20 | **17/20** |
| Paraphrases: relevant page in top five | 4/10 | 7/10 | **7/10** |
| Exact queries: relevant page in top five | **10/10** | 9/10 | **10/10** |
| All queries: mean reciprocal rank at five | 0.517 | 0.573 | **0.628** |
| Exact queries: mean reciprocal rank at five | **0.758** | 0.570 | 0.717 |

Mean reciprocal rank rewards placing the expected page earlier; a page outside the first five contributes zero. The exact-query row shows why top-five coverage alone is insufficient. Hybrid search preserves all ten exact-query hits but sometimes moves them down.

Concrete regressions and misses are retained in the report:

- **“Write a template from scratch”**: expected page goes from keyword rank 1 to semantic rank 7 and hybrid rank 3.
- **`CODER_AI_BUDGET_POLICY`**: keyword rank 1 becomes hybrid rank 2. **`coder_workspace_preset`** has the same regression.
- **Workspace connection hanging on the company VPN**: the labeled page is semantic rank 4 but hybrid rank 7.
- **Opening a remote workspace’s web app on a laptop**: the labeled page remains outside the top five for all three methods.

For integration, preserve a strong exact-title/identifier signal and evaluate fusion changes against these cases. Broaden the labeled set with real documentation questions, error strings, and unrelated questions before treating the current ranking as a production default. Keep the original lexical comparison fixed so tuning cannot obscure regressions.

## Cost: fast retrieval, meaningful first-use download

The recorded measurements used **Apple M5, macOS arm64, Node v26.8.2, and native ONNX Runtime CPU**. They do not measure browser WASM performance, mobile performance, network downloads, or the full Next.js build.

| Local measurement | Result |
| --- | ---: |
| Initial semantic-index build | 43.48 seconds |
| Embeddings computed during that build | 7,083 for 7,670 chunks; duplicate text reused |
| [Cached rebuild](results/cached-build.json), zero new embeddings | 1.71 seconds |
| Warm query embedding, median / p95 over 20 queries | 1.34 / 2.84 ms |
| Vector retrieval plus rank fusion, median / p95 | 3.50 / 5.20 ms |
| Vector-index initialization | 92.72 ms |

The retrieval timing excludes keyword search, query embedding, UI work, and initialization. The evaluator held both indexes and the model and recorded about 623 MB of process RSS; that is whole-process Node memory, not a browser estimate.

The [Firefox 155 browser evaluation](results/browser-evaluation.json) also ran all 20 queries through the WASM worker and matched the Node evaluation's top-five outcomes. Once loaded, query embeddings took **3–14 ms** and vector retrieval plus fusion took **1–4 ms**. Model/vector initialization took **0.57 seconds with locally served/cached assets**. This is not an internet cold-download measurement. Browser memory, slower/mobile devices, and behavior under the production CSP still need validation. An [independent baseline check](results/baseline-parity.json) confirmed full page-order parity with upstream Fumadocs on every query.

Asset sizes below use decimal MB. Gzip figures describe locally compressed data, not an observed transfer from the production host.

| Asset | Uncompressed | Gzip | Relationship to existing search |
| --- | ---: | ---: | --- |
| Existing keyword export | 39.62 MB | 5.92 MB | Retained |
| Document vectors | 11.78 MB | 10.20 MB | Additional |
| Chunk metadata and excerpts | 3.57 MB | 0.62 MB | Additional |
| Quantized model weights | 22.97 MB | Not measured | Additional, cacheable |
| Active ONNX WASM runtime | About 21.6 MB | Not measured | Additional, cacheable |

Tokenizer files and application JavaScript add further bytes. The vector and metadata addition is about **10.82 MB gzip**, before downloading the model and runtime. The main tradeoff is therefore first use and device memory, rather than vector comparison time. Lazy loading, caching, and keeping keyword search usable during initialization are essential. The isolated demo makes semantic loading explicit so its startup cost can be inspected.

## Production integration work

The prototype implements corpus conversion, cached embeddings, binary vector output, a local worker-based comparison UI, and repeatable evaluation. The following changes belong to the production integration and have not been made:

1. **Add an export-time build step.** Initially consume the already sanitized Fumadocs export after [`runNextBuild()`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/apps/docs/scripts/build-versions.mjs#L170), before staging/archive layout. This preserves URLs, headings, and the existing content selection without running the embedding model inside parallel Next compilation. Longer term, expose a stable sanitized-document contract instead of depending on the internal serialized search format. Persist the content-addressed embedding cache separately from Next’s build cache.

2. **Expose a custom search adapter/dialog.** Extend the [`DocsProvider` search options](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/packages/docs-next/src/provider.tsx#L22), which currently hardcode static search. Run model loading, embedding, and vector search in a same-origin module worker. Debounce input, discard stale responses, and preserve keyword results when semantic loading fails. The prototype already exercises these behaviors; production wiring still needs to preserve the existing dialog’s keyboard and accessibility behavior.

3. **Handle version paths and immutable assets.** The stitched build currently exposes latest-version search; single-version archives have their own index paths. Keep that scope explicit. [`archive-layout-helpers.mjs`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/apps/docs/scripts/archive-layout-helpers.mjs#L182) only gives special version-asset treatment to `_next/**` and `api/search`; extend it for semantic artifacts. Use revision-bearing model URLs and content-hashed index URLs to prevent cached model/vector mismatches. Publish their manifest and files together. Add `application/wasm` to the MIME map; `.mjs` is already covered. The router currently grants immutable caching only to fingerprinted Next assets.

4. **Make WASM compatible with the deployed CSP.** The current policy in `apps/docs/vercel.json` and [`apps/router/lib/archive.ts`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/apps/router/lib/archive.ts#L50) allows self-hosted scripts and inline scripts, but lacks `'wasm-unsafe-eval'`. Browser inference needs that targeted allowance. Mirror the policy change in the coder.com reverse proxy, which restates the upstream policy. Use a same-origin module worker and one WASM thread to avoid SharedArrayBuffer and cross-origin-isolation requirements. Test runtime worker/model loading under the actual policy: the existing `csp:check` only enumerates script tags.

5. **Preserve safe, context-correct search text.** [`search.ts`](https://github.com/coder/docs-engine/blob/57a7743407a3d28a322d4d2e337a15dad528d9f4/packages/docs-next/src/search.ts#L78) explains why indexed strings need sanitization: the existing result renderer permits HTML. Do not replace that pipeline with raw Markdown scraping. Keep conditional-content behavior consistent with the selected build target, and render decoded excerpts as plain text. Retain original excerpts separately from tokenizer-decoded embedding text for polished display.

6. **Package a real offline runtime.** Bundle the pinned model, tokenizer, runtime JavaScript, WASM, indexes, and license notices. Disable remote-model fallback and serve through the offline host; browser cache populated during an earlier internet session is insufficient for an air-gapped installation. The dashboard embed also inherits its host’s CSP, so semantic search should remain optional when that policy cannot permit WASM. The setup/download step can run in a connected preparation environment; the packaged runtime must not depend on it.

## Alternatives and recommendation

| Approach | Fit for this project | Main tradeoff |
| --- | --- | --- |
| **Existing ZBSearch + MiniLM, build-time vectors** | **Recommended first implementation:** shares the current engine and static/offline architecture | Browser model download, initialization, and memory |
| Qdrant with a query-embedding service | Consider if corpus size or measured mobile constraints justify server retrieval | Operated service, query endpoint, and separate offline strategy |
| Pagefind | Useful alternative for static lexical search | Does not provide the requested vector semantic retrieval |

Proceed with the current hybrid prototype as the review artifact, then integrate its export step and worker through the existing search seam. Follow [README.md](README.md) to reproduce it locally. The next evidence needed is cold network startup and memory on representative devices, followed by ranking adjustments that keep the demonstrated paraphrase gains while protecting exact documentation terms.
