import { loadBaseline, loadVectors, keywordSearch, vectorSearch, fuse } from './search.mjs';
import { MODEL, REVISION, DIMENSIONS } from './config.mjs';

let baseline;
let semantic;
let semanticPromise;
let queue = Promise.resolve();
let latest = 0;
const send = (type, data = {}) => postMessage({ type, ...data });
async function json(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}. Run npm run setup and npm run index.`);
  return response.json();
}
async function init() {
  const start = performance.now();
  const [raw, manifest, source] = await Promise.all([json('/data/baseline.json'), json('/data/manifest.json'), json('/data/source.json')]);
  if (manifest.sourceSha256 !== source.sha256) throw new Error('Source and vector snapshot differ. Run npm run index.');
  baseline = loadBaseline(raw);
  send('ready', { manifest, baselineLoadMs: performance.now() - start });
}
async function enable() {
  if (semanticPromise) return semanticPromise;
  semanticPromise = (async () => {
    const start = performance.now();
    send('status', { message: 'Loading semantic search from this local site…' });
    const [{ env, pipeline }, chunks, manifest, response] = await Promise.all([
      import('@huggingface/transformers'), json('/data/chunks.json'), json('/data/manifest.json'), fetch('/data/vectors.f32'),
    ]);
    if (!response.ok) throw new Error('Vectors unavailable. Run npm run index.');
    if (manifest.model !== MODEL || manifest.revision !== REVISION || manifest.dimensions !== DIMENSIONS) {
      throw new Error('Model and document index differ. Rebuild with npm run index.');
    }
    const db = loadVectors(chunks, await response.arrayBuffer());
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = `/models/${REVISION}/`;
    env.backends.onnx.wasm.wasmPaths = '/wasm/';
    env.backends.onnx.wasm.numThreads = 1;
    const extractor = await pipeline('feature-extraction', MODEL, { revision: REVISION, dtype: 'q8', device: 'wasm' });
    semantic = { db, extractor };
    send('semantic-ready', { modelLoadMs: performance.now() - start });
  })().catch(error => {
    semanticPromise = undefined;
    throw error;
  });
  return semanticPromise;
}
onmessage = ({ data }) => {
  if (data.type === 'init') { init().catch(error => send('error', { message: error.message })); return; }
  if (data.type === 'enable') { enable().catch(error => send('semantic-error', { message: error.message })); return; }
  if (data.type !== 'search') return;
  latest = data.id;
  queue = queue.then(async () => {
    if (data.id !== latest || !baseline) return;
    const query = data.query.trim().slice(0, 500);
    const start = performance.now();
    const keyword = await keywordSearch(baseline, query);
    const keywordMs = performance.now() - start;
    send('keyword', { id: data.id, results: keyword, keywordMs });
    if (!semantic || !query) return;
    const embedStart = performance.now();
    const output = await semantic.extractor(query, { pooling: 'mean', normalize: true });
    const embeddingMs = performance.now() - embedStart;
    if (data.id !== latest) return;
    const scanStart = performance.now();
    const vectors = await vectorSearch(semantic.db, Array.from(output.data));
    const hybrid = fuse(keyword, vectors);
    send('results', { id: data.id, semantic: vectors, hybrid,
      embeddingMs, retrievalMs: performance.now() - scanStart, keywordMs });
  }).catch(error => send('semantic-error', { message: error.message }));
};
