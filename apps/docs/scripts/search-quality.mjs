// Checks a search change against a fixed query set; refer to ARCHITECTURE.md ("Search quality").
//   search-quality.mjs run <out dir> <results.json>     top 10 pages per query: keyword, vector, hybrid
//   search-quality.mjs compare <before.json> <after.json>
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEmbeddingModel, fuseResults, vectorSearch } from "@coder/docs-next/semantic-search";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import { compareRuns, topPages } from "./search-quality-helpers.mjs";

const QUERIES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "search-quality-queries.json",
);
const K = 10;

async function loadSemanticIndex(outDir) {
  const metaFile = path.join(outDir, "api/search-semantic/meta.json");
  const meta = JSON.parse(await readFile(metaFile, "utf8"));
  const table = async (file) =>
    new Int8Array(await readFile(path.resolve(path.dirname(metaFile), file)));
  return {
    meta,
    model: createEmbeddingModel(meta.vocab, await table(meta.tokens), meta.dims),
    vectors: await table(meta.vectors),
  };
}

async function run(outDir, resultsFile) {
  const index = await readFile(path.join(outDir, "api/search"));
  // The static client fetches its index; answer that one request from the export on disk.
  globalThis.fetch = async () => new Response(index);
  const keyword = staticClient({ from: "/api/search" });
  const semantic = await loadSemanticIndex(outDir);
  const groups = JSON.parse(await readFile(QUERIES, "utf8"));
  const queries = [];
  for (const [group, list] of Object.entries(groups)) {
    for (const query of list) {
      const keywordResults = await keyword.search(query);
      const vector = vectorSearch(query, semantic);
      const pages = semantic.meta.pages;
      queries.push({
        group,
        query,
        results: {
          keyword: topPages(keywordResults, K),
          vector: topPages(
            vector.map((section) => ({ url: pages[section.page]?.url ?? section.url })),
            K,
          ),
          hybrid: topPages(fuseResults(query, keywordResults, vector, pages), K),
        },
      });
    }
  }
  await writeFile(resultsFile, `${JSON.stringify({ queries }, null, 2)}\n`);
  console.log(`[search-quality] ${queries.length} queries -> ${resultsFile}`);
}

async function compare(beforeFile, afterFile) {
  const read = async (file) => JSON.parse(await readFile(file, "utf8"));
  const { modes } = compareRuns(await read(beforeFile), await read(afterFile));
  for (const [mode, { overlap5, overlap10, top3Changed }] of Object.entries(modes)) {
    console.log(
      `${mode}: overlap@5 ${overlap5.toFixed(3)}, overlap@10 ${overlap10.toFixed(3)}, top 3 changed for ${top3Changed.length}`,
    );
    for (const change of top3Changed) {
      console.log(`  ${JSON.stringify(change.query)}`);
      console.log(`    before: ${change.before.join("  ")}`);
      console.log(`    after:  ${change.after.join("  ")}`);
    }
  }
}

const [command, a, b] = process.argv.slice(2);
if (command === "run" && a && b) await run(path.resolve(a), path.resolve(b));
else if (command === "compare" && a && b) await compare(a, b);
else {
  console.error(
    "usage: search-quality.mjs run <out dir> <results.json> | compare <before> <after>",
  );
  process.exit(2);
}
