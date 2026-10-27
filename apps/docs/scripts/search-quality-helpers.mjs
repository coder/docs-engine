// Pure helpers for search-quality.mjs: page lists from search results, and run-to-run comparison.

/**
 * The first `k` distinct pages a result list links to, without their anchors.
 * @param {{ url: string }[]} results
 * @param {number} k
 */
export function topPages(results, k) {
  const pages = [];
  for (const { url } of results) {
    const page = url.split("#")[0] ?? url;
    if (!pages.includes(page)) pages.push(page);
    if (pages.length === k) break;
  }
  return pages;
}

/**
 * Shared pages in the top `k` of two lists, over the longer of the two (1 when both are empty).
 * @param {string[]} a
 * @param {string[]} b
 * @param {number} k
 */
export function overlapAt(a, b, k) {
  const left = a.slice(0, k);
  const right = new Set(b.slice(0, k));
  const size = Math.max(left.length, right.size);
  if (size === 0) return 1;
  return left.filter((page) => right.has(page)).length / size;
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

/**
 * Mean overlap@5 and @10 per search mode, and the queries whose top 3 pages changed.
 * @param {{ queries: { query: string, results: Record<string, string[]> }[] }} before
 * @param {{ queries: { query: string, results: Record<string, string[]> }[] }} after
 */
export function compareRuns(before, after) {
  const key = (run) => run.queries.map(({ query }) => query).join("\n");
  if (key(before) !== key(after)) throw new Error("the two runs cover different queries");
  const modes = {};
  for (const mode of Object.keys(before.queries[0]?.results ?? {})) {
    const pairs = before.queries.map((entry, i) => ({
      query: entry.query,
      before: entry.results[mode] ?? [],
      after: after.queries[i]?.results[mode] ?? [],
    }));
    modes[mode] = {
      overlap5: mean(pairs.map((pair) => overlapAt(pair.before, pair.after, 5))),
      overlap10: mean(pairs.map((pair) => overlapAt(pair.before, pair.after, 10))),
      top3Changed: pairs
        .filter((pair) => pair.before.slice(0, 3).join() !== pair.after.slice(0, 3).join())
        .map((pair) => ({
          query: pair.query,
          before: pair.before.slice(0, 3),
          after: pair.after.slice(0, 3),
        })),
    };
  }
  return { modes };
}
