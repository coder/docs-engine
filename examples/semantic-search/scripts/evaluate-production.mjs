// Uses the same retrieval functions as the integrated Fumadocs search worker.
// Labels in short-queries.json were selected from source pages before retrieval.
// Usage: node evaluate-production.mjs [api/search-file semantic-directory report-name]
// With no arguments, evaluate the retained prototype embeddings using the new core.
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { arch, cpus, platform } from 'node:os';
import { resolve } from 'node:path';
import {
  CANDIDATE_LIMIT, KEYWORD_WEIGHT, VECTOR_WEIGHT, RRF_K,
  createKeywordIndex, createVectorIndex, keywordSearch, vectorSearch, fuseResults,
} from '../../../packages/docs-search/dist/index.js';
import { loadModel } from './model.mjs';

const root = resolve(import.meta.dirname, '..');
const readJson = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const [searchFileArg, semanticDirArg, reportNameArg] = process.argv.slice(2);
if (Boolean(searchFileArg) !== Boolean(semanticDirArg)) {
  throw new Error('Supply both the api/search file and semantic output directory, or neither');
}
const productionAssets = Boolean(semanticDirArg);
const dataDir = semanticDirArg ? resolve(semanticDirArg) : resolve(root, 'public/data');
const reportName = reportNameArg ?? (productionAssets
  ? 'production-short-query-evaluation' : 'retained-core-short-query-evaluation');
if (!/^[a-z0-9-]+$/i.test(reportName)) throw new Error('Invalid report name');
const labelsBytes = await readFile(resolve(root, 'short-queries.json'));
const queries = JSON.parse(labelsBytes);
const sourceFile = searchFileArg ? resolve(searchFileArg) : resolve(dataDir, 'baseline.json');
const sourceBytes = await readFile(sourceFile);
const manifest = JSON.parse(await readFile(resolve(dataDir, 'manifest.json'), 'utf8'));
const chunksBytes = await readFile(resolve(dataDir, productionAssets ? manifest.chunks : 'chunks.json'));
const vectorBytes = await readFile(resolve(dataDir, productionAssets ? manifest.vectors : 'vectors.f32'));
for (const [label, bytes, expected] of [
  ['source', sourceBytes, manifest.sourceSha256],
  ['chunks', chunksBytes, manifest.chunksSha256],
  ['vectors', vectorBytes, manifest.vectorsSha256],
]) {
  if (expected && sha256(bytes) !== expected) throw new Error(`${label} changed: rebuild the vector index`);
}
if (!manifest.sourceSha256) throw new Error('Manifest must identify the indexed source');
const source = JSON.parse(sourceBytes);
const pages = new Set(Object.values(source.docs.docs).map(row => row.page_id));
for (const query of queries) {
  for (const page of query.expected) {
    if (!pages.has(page)) throw new Error(`Unknown expected page ${page}`);
  }
  if ((query.kind === 'out-of-domain') !== (query.expected.length === 0)) {
    throw new Error(`Only out-of-domain queries may have no expected page: ${query.query}`);
  }
}

let start = performance.now();
const keywordIndex = await createKeywordIndex(source);
const keywordLoadMs = performance.now() - start;
start = performance.now();
const vectorIndex = createVectorIndex(JSON.parse(chunksBytes), vectorBytes.buffer.slice(
  vectorBytes.byteOffset, vectorBytes.byteOffset + vectorBytes.byteLength,
));
const vectorLoadMs = performance.now() - start;
start = performance.now();
const extractor = await loadModel();
const modelLoadMs = performance.now() - start;
const rows = [];
let firstEmbeddingMs;
try {
  start = performance.now();
  await extractor('Initialize the local documentation search model.', { pooling: 'mean', normalize: true });
  firstEmbeddingMs = performance.now() - start;
  for (const query of queries) {
    start = performance.now();
    const keyword = await keywordSearch(keywordIndex, query.query);
    const keywordMs = performance.now() - start;
    start = performance.now();
    const embedding = await extractor(query.query, { pooling: 'mean', normalize: true });
    const embeddingMs = performance.now() - start;
    start = performance.now();
    const vector = await vectorSearch(vectorIndex, Array.from(embedding.data));
    const hybrid = fuseResults(keyword, vector);
    const retrievalMs = performance.now() - start;
    const lists = { keyword, vector, hybrid };
    const ranks = Object.fromEntries(Object.entries(lists).map(([name, list]) => {
      const index = list.findIndex(result => query.expected.includes(result.pageId));
      return [name, index < 0 ? null : index + 1];
    }));
    rows.push({
      ...query, ranks, timing: { keywordMs, embeddingMs, retrievalMs },
      resultCounts: Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.length])),
      top5: Object.fromEntries(Object.entries(lists).map(([name, list]) => [name,
        list.slice(0, 5).map(result => ({
          page: result.pageId, url: result.url, title: result.title, score: result.score,
          keywordRank: result.keywordRank, vectorRank: result.vectorRank,
        })),
      ])),
    });
    console.log(`${query.kind.padEnd(13)} ranks ${JSON.stringify(ranks)} ${query.query}`);
  }
} finally {
  await extractor.dispose();
}

function percentile(values, p) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
}
const names = ['keyword', 'vector', 'hybrid'];
function metrics(subset) {
  return Object.fromEntries(names.map(name => [name, {
    queries: subset.length,
    hitsAt1: subset.filter(row => row.ranks[name] === 1).length,
    hitsAt5: subset.filter(row => row.ranks[name] && row.ranks[name] <= 5).length,
    hitAt5: subset.filter(row => row.ranks[name] && row.ranks[name] <= 5).length / subset.length,
    mrrAt5: subset.reduce((sum, row) => sum + (
      row.ranks[name] && row.ranks[name] <= 5 ? 1 / row.ranks[name] : 0
    ), 0) / subset.length,
  }]));
}
const relevant = rows.filter(row => row.expected.length > 0);
const unrelated = rows.filter(row => row.kind === 'out-of-domain');
const hit = (row, name) => row.ranks[name] && row.ranks[name] <= 5;
const summaryRow = row => ({ query: row.query, kind: row.kind, expected: row.expected, ranks: row.ranks });
const report = {
  measuredAt: new Date().toISOString(),
  environment: {
    node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model,
    runtime: 'ONNX Runtime CPU (Node); these are not browser latency measurements',
  },
  implementation: {
    module: 'packages/docs-search/dist/index.js',
    ranking: `${VECTOR_WEIGHT}/(${RRF_K}+vectorRank) + ${KEYWORD_WEIGHT}/(${RRF_K}+keywordRank)`,
    vectorWeight: VECTOR_WEIGHT, keywordWeight: KEYWORD_WEIGHT, rrfK: RRF_K,
    candidateLimit: CANDIDATE_LIMIT,
    keywordBaseline: 'Integrated keyword retrieval using the same static Fumadocs index and fulltext/groupBy parameters. Up to 30 unique pages; differs from the old prototype\'s 60 rendered-row cutoff.',
  },
  corpus: {
    source: productionAssets
      ? { source: 'Production Fumadocs static export', path: sourceFile, sha256: sha256(sourceBytes), bytes: sourceBytes.length }
      : await readJson('public/data/source.json'),
    assets: productionAssets ? 'Production section-aware chunks and build output' : 'Retained prototype chunks and vectors; new retrieval core only',
    manifest,
    artifactHashes: { source: sha256(sourceBytes), chunks: sha256(chunksBytes), vectors: sha256(vectorBytes) },
  },
  evaluation: {
    queryFile: 'examples/semantic-search/short-queries.json', queryFileSha256: sha256(labelsBytes),
    queries: rows.length, relevanceQueries: relevant.length, outOfDomainQueries: unrelated.length,
    maxWords: Math.max(...queries.map(query => query.query.split(/\s+/).length)), cutoff: 5,
    labels: 'Source-grounded synthetic labels chosen before retrieval, without query-specific ranking adjustments. Multiple acceptable pages allowed for ambiguous brief queries. Not exhaustive relevance judgments or user traffic.',
    outOfDomain: 'Excluded from hit-rate and MRR denominators. Empty-result behavior is reported separately; there is no calibrated semantic confidence threshold.',
  },
  metrics: {
    allRelevant: metrics(relevant),
    shortTopic: metrics(rows.filter(row => row.kind === 'short-topic')),
    exact: metrics(rows.filter(row => row.kind === 'exact')),
  },
  regressionsAt5: relevant.filter(row => hit(row, 'keyword') && !hit(row, 'hybrid')).map(summaryRow),
  improvementsAt5: relevant.filter(row => !hit(row, 'keyword') && hit(row, 'hybrid')).map(summaryRow),
  outOfDomain: Object.fromEntries(names.map(name => [name, {
    queries: unrelated.length,
    queriesReturningResults: unrelated.filter(row => row.resultCounts[name] > 0).length,
    queriesReturningNoResults: unrelated.filter(row => row.resultCounts[name] === 0).length,
  }])),
  timing: {
    keywordLoadMs, vectorLoadMs, modelLoadMs, firstEmbeddingMs,
    warmEmbeddingMedianMs: percentile(rows.map(row => row.timing.embeddingMs), 0.5),
    warmEmbeddingP95Ms: percentile(rows.map(row => row.timing.embeddingMs), 0.95),
    keywordMedianMs: percentile(rows.map(row => row.timing.keywordMs), 0.5),
    retrievalMedianMs: percentile(rows.map(row => row.timing.retrievalMs), 0.5),
    retrievalP95Ms: percentile(rows.map(row => row.timing.retrievalMs), 0.95),
  },
  memory: process.memoryUsage(), rows,
};
await mkdir(resolve(root, 'results'), { recursive: true });
await writeFile(resolve(root, `results/${reportName}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  metrics: report.metrics, improvementsAt5: report.improvementsAt5,
  regressionsAt5: report.regressionsAt5, outOfDomain: report.outOfDomain, timing: report.timing,
}, null, 2));
