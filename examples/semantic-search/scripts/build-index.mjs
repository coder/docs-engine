import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { loadModel } from './model.mjs';
import { sectionsFromExport, chunkSections } from '../src/chunks.mjs';
import { MODEL, REVISION, DIMENSIONS, MAX_TOKENS, OVERLAP_TOKENS } from '../src/config.mjs';

const root = resolve(import.meta.dirname, '..');
const data = resolve(root, 'public/data');
const sourceBytes = await readFile(resolve(data, 'baseline.json'));
const raw = JSON.parse(sourceBytes);
const start = performance.now();
const extractor = await loadModel();
console.log(`Loaded ${MODEL} (q8) in ${((performance.now() - start) / 1000).toFixed(2)} s`);
const chunks = chunkSections(sectionsFromExport(raw), extractor.tokenizer);
const matrix = new Float32Array(chunks.length * DIMENSIONS);
await mkdir(resolve(root, '.cache'), { recursive: true });
const cachePath = resolve(root, '.cache/embeddings.json');
const cache = await readFile(cachePath, 'utf8').then(JSON.parse, () => ({}));
const keyFor = chunk => createHash('sha256').update(`${MODEL}:${REVISION}:q8:mean:normalized:v1:${chunk.embeddingText}`).digest('hex');
let newlyEmbedded = 0;
let cacheDirty = false;
const embeddingStart = performance.now();
for (let i = 0; i < chunks.length; i += 16) {
  const batch = chunks.slice(i, i + 16);
  const missing = batch.filter(c => !cache[keyFor(c)]);
  if (missing.length) {
    const output = await extractor(missing.map(c => c.embeddingText), { pooling: 'mean', normalize: true });
    const rows = output.tolist();
    missing.forEach((c, j) => { cache[keyFor(c)] = rows[j]; });
    newlyEmbedded += missing.length;
    cacheDirty = true;
  }
  batch.forEach((c, j) => {
    const vector = cache[keyFor(c)];
    if (vector.length !== DIMENSIONS || vector.some(v => !Number.isFinite(v))) throw new Error(`Invalid vector ${c.id}`);
    matrix.set(vector, (i + j) * DIMENSIONS);
  });
  if (i % 256 === 0) {
    console.log(`${Math.min(i + 16, chunks.length)}/${chunks.length} chunks (${newlyEmbedded} new)`);
    if (cacheDirty) {
      await writeFile(cachePath, JSON.stringify(cache));
      cacheDirty = false;
    }
  }
}
if (cacheDirty) await writeFile(cachePath, JSON.stringify(cache));
const metadata = chunks.map(({ embeddingText, ...chunk }) => chunk);
const chunkBytes = Buffer.from(JSON.stringify(metadata));
// Explicit little endian encoding makes the published binary portable.
const vectorBytes = Buffer.alloc(matrix.length * 4);
matrix.forEach((v, i) => vectorBytes.writeFloatLE(v, i * 4));
await writeFile(resolve(data, 'chunks.json'), chunkBytes);
await writeFile(resolve(data, 'vectors.f32'), vectorBytes);
const manifest = {
  format: 1, model: MODEL, revision: REVISION, dtype: 'q8', pooling: 'mean', normalized: true,
  dimensions: DIMENSIONS, maxTokens: MAX_TOKENS, overlapTokens: OVERLAP_TOKENS,
  sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'),
  chunksSha256: createHash('sha256').update(chunkBytes).digest('hex'),
  vectorsSha256: createHash('sha256').update(vectorBytes).digest('hex'),
  pages: new Set(chunks.map(c => c.page_id)).size, chunks: chunks.length,
  originalRecords: Object.keys(raw.docs.docs).length,
  bytes: { baseline: sourceBytes.length, baselineGzip: gzipSync(sourceBytes).length,
    chunks: chunkBytes.length, chunksGzip: gzipSync(chunkBytes).length,
    vectors: vectorBytes.length, vectorsGzip: gzipSync(vectorBytes).length },
  build: { seconds: (performance.now() - start) / 1000,
    embeddingSeconds: (performance.now() - embeddingStart) / 1000, newlyEmbedded },
};
await writeFile(resolve(data, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
await extractor.dispose();
