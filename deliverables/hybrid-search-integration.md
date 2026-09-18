# Hybrid search integrated into Coder Docs

The existing search button and Cmd/Ctrl+K dialog in `apps/docs` now search
with fixed **75% semantic / 25% keyword** weighting. Embeddings are generated
during the normal static build, then queries run locally in a browser worker.
There is no query API, API key, vector service, or server to operate.

The implementation is in the feature branch `feat/hybrid-docs-search`, based on engine
commit `57a7743407a3d28a322d4d2e337a15dad528d9f4`. It has not been deployed.
This brief describes the actual integration; the earlier prototype ZIP is
retained separately and does not contain this integration.

Following review of the initial model download, the proposed production
direction is a small search backend serving the same retrieval core. That
backend has not been implemented. This branch preserves the tested browser
implementation and evaluation so they can be reviewed and demonstrated.

## Try the actual site

After starting the local preview, open
[the Claude Code page](http://127.0.0.1:4174/beta-docs/ai-coder/ai-gateway/clients/claude-code/).
Use its Search button or Cmd/Ctrl+K, then try `Claude gateway`, `AI budget`,
`VPN timeout`, or `CODER_AI_BUDGET_POLICY`. The model starts automatically;
keyword search works while it loads or if semantic search is unavailable.

To restart the existing build from the checkout root:

```sh
DOCS_BASE_PATH=/beta-docs pnpm --filter @coder/docs-site preview
```

The [reproduction guide](../packages/docs-search/README.md) includes a fresh
dependency install, a pinned content checkout, full build, local preview,
embedding-cache settings, and evaluation commands.

![The native docs search with Claude gateway results](../examples/semantic-search/results/actual-site-search.png)

## Implementation

1. The normal build exports the same sanitized Fumadocs keyword index, then
   creates overlapping section chunks with titles and headings first.
2. Pinned Apache-2.0 MiniLM embeddings run through Transformers.js and ONNX
   Runtime. Content hashes reuse embeddings for unchanged chunks.
3. The browser worker embeds the short query and scans normalized float32
   vectors. Exact scanning is simple and fast for the current 7,816 chunks.
4. Results are grouped by page and combined with weighted rank fusion:
   `0.75 / (60 + vectorRank) + 0.25 / (60 + keywordRank)`. This gives vector
   ranking three times the contribution without mixing incompatible raw scores.
5. Fumadocs retains its styling, keyboard controls, and section navigation.
   Stale requests cannot replace newer input. The existing keyword engine
   (ZBSearch) remains the fallback.

The public docs build enables hybrid search by default;
`DOCS_SEMANTIC_SEARCH=0` opts out. The offline app keeps its existing default.

## Measured results

The actual site build used 451 pages from content commit
`d2a7454d79ee727fc0b1df034f55b55fd8c22bb9`. Labels were selected before
retrieval: 24 short topics and 12 exact terms, each one to three words.

| Expected page in the top five | Keywords | Vectors | Hybrid 75/25 |
| --- | ---: | ---: | ---: |
| All relevant queries | 22/36 | 30/36 | 30/36 |
| Short topics | 11/24 | 18/24 | 18/24 |
| Exact terms and identifiers | 11/12 | 12/12 | 12/12 |

Hybrid had eight gains and no losses against keyword search at this cutoff.
`Claude gateway`, `AI budget`, `VPN timeout`, and `idle shutdown` each ranked
an expected page first. The same hybrid 30/36 result was reproduced in Firefox.

On an Apple M5 with Firefox 155, the production worker's 40 measured queries
took **10 ms median / 15 ms p95** after initialization, including keyword
retrieval, WASM embedding, vector lookup, fusion, and worker messaging.
The UI adds a 100 ms debounce; three observed input-to-hybrid updates took
122–129 ms. Initialization took 572 ms with localhost/cached assets.
These are local measurements, not internet cold-load or mobile benchmarks.

The full build completed in 46.9 seconds. Its semantic step took 10.2 seconds
with 692 new embeddings and the rest cached; this is not a cold embedding build.

Verification passed 248 relevant tests across retrieval, dialog/client,
build scripts, and routing, plus package typechecks and the full Next.js
static export. The CSP check permitted all scripts across 454 exported HTML
pages. Browser checks confirmed automatic startup, same-origin semantic
requests, `application/wasm`, Escape/Cmd+K reopening without model restart,
and arrow/Enter navigation to `/beta-docs/admin/networking/troubleshooting/#vpns`.
No search runtime or CSP errors were observed during queries.

Evidence:

- [Frozen query labels](../examples/semantic-search/short-queries.json)
- [Actual-site Node evaluation](../examples/semantic-search/results/actual-site-short-query-evaluation.json)
- [Actual production worker in Firefox](../examples/semantic-search/results/actual-site-browser-evaluation.json)

## Tradeoffs and deployment

Initial transfer is the main cost: semantic assets add about **62 MB before
compression**, alongside the existing 40 MB keyword export. The quantized
model alone is 23 MB, WASM is 22 MB, and vectors are 12 MB. Loading is deferred
until search opens, assets use immutable cache URLs, and queries stay on the
device. Measure cold-load behavior on real networks before broad rollout.

The fixed weights still miss some intended pages, including `login expires`
and `shell customization`. Four unrelated queries are evaluated separately;
hybrid returned nearby docs for all four. Similarity is not a confidence
score. This small synthetic set supports regression testing, not a general
quality guarantee.

Repository hosting policies allow WebAssembly compilation. The separate
`coder.com/beta-docs` reverse proxy must also allow `'wasm-unsafe-eval'` in
`script-src` (and `'self'` if it defines `worker-src`). That proxy configuration
is outside this checkout; without the corresponding policy, the live site
will retain keyword fallback. No production configuration or deployment has
been changed, and no message has been sent to Nick.
