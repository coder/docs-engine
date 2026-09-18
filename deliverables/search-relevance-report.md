# Coder Docs search relevance: short-query evaluation

On a 451-page Coder Docs build, fixed 75% vector / 25% keyword hybrid search
placed an expected page in the first three results for **30 of 36 short queries
(83.3%)**, versus **19 of 36 (52.8%)** for the keyword baseline. At the first
five results, the comparison was **30/36 (83.3%) versus 22/36 (61.1%)**.

These are development-evaluation results measured on September 17, 2026.
The ranking runs in both Node and the browser; moving the same model, index,
and ranking to a backend does not require changing this retrieval method.
An HTTP search backend has not yet been implemented or benchmarked.

## What was measured

- **Corpus:** 451 real documentation pages, 7,816 embedded chunks, from
  `coder/coder` commit `d2a7454d79ee727fc0b1df034f55b55fd8c22bb9`.
- **Queries:** 24 short topics and 12 exact titles/terms/identifiers, each
  one to three words. Four unrelated queries are reported separately.
- **Labels:** agent-authored, source-grounded expected pages, selected before
  retrieval. Some ambiguous queries allow multiple expected pages.
- **Metric:** Hit@N is the fraction of queries with at least one labeled
  expected page among the first N unique page results. It does not mean that
  N results are all relevant. This is not a per-result precision measurement.
- **Baseline:** ZBSearch using the same Fumadocs static export and
  fulltext/grouping parameters as the integration. Retrieval keeps up to
  30 unique pages. This is a local comparison, not production traffic analysis
  or a replay of the deployed dialog's rendered-row cutoff.
- **Semantic model:** pinned quantized `Xenova/all-MiniLM-L6-v2`, with
  normalized 384-dimensional vectors and exact cosine search.
- **Hybrid ranking:** `0.75 / (60 + vectorRank) + 0.25 / (60 + keywordRank)`;
  an absent branch contributes zero. Weights stay fixed across queries.

## Overall results

All percentages below use the same 36 in-domain queries. Top-3 and top-10
figures were computed from the saved per-query ranks, without changing or
rerunning retrieval. The four cutoffs matched the production worker's
independent Firefox execution.

| Metric | Keyword baseline | Vectors only | Hybrid 75/25 |
| --- | ---: | ---: | ---: |
| Hit@1 | 8/36 — 22.2% | 19/36 — 52.8% | **20/36 — 55.6%** |
| Hit@3 | 19/36 — 52.8% | 28/36 — 77.8% | **30/36 — 83.3%** |
| Hit@5 | 22/36 — 61.1% | 30/36 — 83.3% | **30/36 — 83.3%** |
| Hit@10 | 27/36 — 75.0% | **33/36 — 91.7%** | 31/36 — 86.1% |
| Mean reciprocal rank @5 | 0.371 | 0.648 | **0.667** |

Mean reciprocal rank gives a query 1 point for an expected page at rank 1,
1/2 at rank 2, and so on through rank 5; a miss gets zero, then scores are
averaged. Hybrid improves first-result placement, while vectors alone find
more expected pages by rank 10. The evaluation does not establish 75/25 as
an optimal weight.

| Query category, Hit@5 | Keyword baseline | Vectors only | Hybrid 75/25 |
| --- | ---: | ---: | ---: |
| Short topics | 11/24 — 45.8% | 18/24 — 75.0% | 18/24 — 75.0% |
| Exact terms / identifiers | 11/12 — 91.7% | 12/12 — 100% | 12/12 — 100% |

Hybrid adds eight successful queries at the top-five cutoff and loses none
against the keyword baseline. This does not mean every rank improves:
`CODER_AI_BUDGET_POLICY` moves from rank 1 to rank 2.

## Example improvements and remaining misses

Numbers are the rank of the first expected page. A dash means no expected
page appeared within that method's 30 returned candidates.

| Query | Keyword rank | Vector rank | Hybrid rank |
| --- | ---: | ---: | ---: |
| Claude gateway | 4 | 1 | 1 |
| VPN timeout | 14 | 1 | 1 |
| idle shutdown | 8 | 1 | 1 |
| startup failed | 9 | 1 | 1 |
| workspace files | 18 | 22 | 3 |
| login expires | — | 4 | 11 |
| shell customization | — | 3 | 11 |
| CODER_AI_BUDGET_POLICY | 1 | 4 | 2 |

The six hybrid misses at the top-five cutoff are `keep disk` (rank 17),
`login expires` (11), `choose instance size` (13), `local browser app` (9),
`inject user credentials` (15), and `shell customization` (11).

For `banana bread`, `lunar eclipse`, `mortgage refinancing`, and `zzzxqv999`,
hybrid and vectors return nearby documentation for all four queries. Keywords
return results for one. There is no calibrated relevance threshold or reliable
"none of these docs apply" behavior yet.

## Interpretation and next validation

This is a small, handcrafted development set used during implementation,
not a held-out evaluation or evidence of a production-wide success rate.
Expected-page labels have not been independently reviewed by Nick or real
users and are not exhaustive judgments of every returned page. Do not call
83.3% a general "search accuracy" score. We cannot claim precision@N or graded
nDCG from these labels.

The next useful validation is a separate set of real, anonymized query
examples, with Nick or another documentation expert judging the pooled
results without knowing which method produced them. That would let us check
precision, grade relevance, evaluate no-result behavior, and tune weights
without evaluating on the same queries used for development.

## Evidence and reproduction

- [Per-query ranks and expected pages (CSV)](search-relevance-queries.csv)
- [Frozen labels](../examples/semantic-search/short-queries.json)
- [Node results, including each method's top-five titles and URLs](../examples/semantic-search/results/actual-site-short-query-evaluation.json)
- [Production worker results in Firefox](../examples/semantic-search/results/actual-site-browser-evaluation.json)
- [Build and evaluation instructions](../packages/docs-search/README.md)

The report and label hashes were checked while preparing this summary, and
saved top-five result lists were checked against their reported ranks.

```text
Source SHA-256:
9dbee4f491961d80397cbee475a575c050fc1b87a5ced12539fe51fda4c94e44
Labels SHA-256:
b611c41aea8e12a04f45a5a70131b9e43e3fe2ac7edb697a83155ab1fc1384b8
```
