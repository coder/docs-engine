import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cpus, platform, arch } from 'node:os';
import { createHash } from 'node:crypto';
import { loadModel } from './model.mjs';
import { loadBaseline, loadVectors, keywordSearch, vectorSearch, fuse } from '../src/search.mjs';

const root = resolve(import.meta.dirname, '..');
const readJson = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const queries = await readJson('evaluation-queries.json');
const sourceBytes = await readFile(resolve(root, 'public/data/baseline.json'));
const source = JSON.parse(sourceBytes);
const manifest = await readJson('public/data/manifest.json');
if (createHash('sha256').update(sourceBytes).digest('hex') !== manifest.sourceSha256) throw new Error('Source changed: rebuild the vector index');
let t = performance.now();
const baseline = loadBaseline(source);
const baselineLoadMs = performance.now() - t;
t = performance.now();
const buffer = await readFile(resolve(root, 'public/data/vectors.f32'));
const vectors = loadVectors(await readJson('public/data/chunks.json'), buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
const vectorLoadMs = performance.now() - t;
t = performance.now();
const extractor = await loadModel();
const modelLoadMs = performance.now() - t;
t = performance.now();
await extractor('Initialize the local documentation search model.', { pooling: 'mean', normalize: true });
const firstEmbeddingMs = performance.now() - t;
const rows = [];
for (const query of queries) {
  t = performance.now();
  const keyword = await keywordSearch(baseline, query.query);
  const keywordMs = performance.now() - t;
  t = performance.now();
  const embedding = await extractor(query.query, { pooling: 'mean', normalize: true });
  const embeddingMs = performance.now() - t;
  t = performance.now();
  const semantic = await vectorSearch(vectors, Array.from(embedding.data));
  const hybrid = fuse(keyword, semantic);
  const retrievalMs = performance.now() - t;
  const lists = { keyword, semantic, hybrid };
  const ranks = Object.fromEntries(Object.entries(lists).map(([name, list]) => {
    const index = list.findIndex(result => query.expected.includes(result.page_id));
    return [name, index < 0 ? null : index + 1];
  }));
  rows.push({ ...query, ranks, timing: { keywordMs, embeddingMs, retrievalMs },
    top5: Object.fromEntries(Object.entries(lists).map(([name, list]) => [name,
      list.slice(0, 5).map(r => ({ page: r.page_id, url: r.url, title: r.title }))])) });
  console.log(`${query.kind.padEnd(10)} ranks ${JSON.stringify(ranks)} ${query.query}`);
}
function percentile(values, p) { return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]; }
function metrics(rows) {
  return Object.fromEntries(['keyword', 'semantic', 'hybrid'].map(name => [name, {
    hitAt5: rows.filter(r => r.ranks[name] && r.ranks[name] <= 5).length / rows.length,
    mrrAt5: rows.reduce((sum, r) => sum + (r.ranks[name] && r.ranks[name] <= 5 ? 1 / r.ranks[name] : 0), 0) / rows.length,
  }]));
}
const report = {
  measuredAt: new Date().toISOString(),
  environment: { node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model, runtime: 'ONNX Runtime CPU (Node), not a browser latency measurement' },
  manifest, corpusSource: await readJson('public/data/source.json'),
  evaluation: { queries: rows.length, cutoff: 5, labels: 'Independent source-grounded synthetic labels, chosen before retrieval. Not exhaustive relevance judgments.' },
  metrics: { all: metrics(rows), paraphrase: metrics(rows.filter(r => r.kind === 'paraphrase')), exact: metrics(rows.filter(r => r.kind === 'exact')) },
  timing: { baselineLoadMs, vectorLoadMs, modelLoadMs, firstEmbeddingMs,
    warmEmbeddingMedianMs: percentile(rows.map(r => r.timing.embeddingMs), .5),
    warmEmbeddingP95Ms: percentile(rows.map(r => r.timing.embeddingMs), .95),
    retrievalMedianMs: percentile(rows.map(r => r.timing.retrievalMs), .5),
    retrievalP95Ms: percentile(rows.map(r => r.timing.retrievalMs), .95) },
  memory: process.memoryUsage(), rows,
};
await mkdir(resolve(root, 'results'), { recursive: true });
await writeFile(resolve(root, 'results/evaluation.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ metrics: report.metrics, timing: report.timing }, null, 2));
await extractor.dispose();
