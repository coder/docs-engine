import { mkdir, readFile, writeFile, copyFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { MODEL, REVISION, MODEL_FILES, SOURCE } from '../src/config.mjs';

const root = resolve(import.meta.dirname, '..');
async function download(url, target) {
  await mkdir(dirname(target), { recursive: true });
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(target, bytes);
  console.log(`Downloaded ${target.slice(root.length + 1)} (${(bytes.length / 1e6).toFixed(2)} MB)`);
}
async function exists(path) { return stat(path).then(() => true, () => false); }
const sourceArg = process.argv.indexOf('--source');
if (sourceArg >= 0 && !process.argv[sourceArg + 1]) throw new Error('--source requires a path');
const baseline = resolve(root, 'public/data/baseline.json');
const snapshot = resolve(root, 'snapshot/baseline.json.gz');
await mkdir(dirname(baseline), { recursive: true });
if (sourceArg >= 0) {
  const local = resolve(process.argv[sourceArg + 1]);
  if (local !== baseline) await copyFile(local, baseline);
} else if (!(await exists(baseline)) && await exists(snapshot) && !process.argv.includes('--refresh-source')) {
  await writeFile(baseline, gunzipSync(await readFile(snapshot)));
} else if (!(await exists(baseline)) || process.argv.includes('--refresh-source')) {
  await download(SOURCE, baseline);
}
const bytes = await readFile(baseline);
const parsed = JSON.parse(bytes);
if (parsed.type !== 'advanced' || !parsed.docs?.docs) throw new Error('Expected a Fumadocs advanced static search export');
const metadataFile = resolve(root, 'public/data/source.json');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const previous = await readFile(metadataFile, 'utf8').then(JSON.parse, () =>
  readFile(resolve(root, 'snapshot/source.json'), 'utf8').then(JSON.parse, () => ({})));
const metadata = previous.sha256 === sha256 ? previous : {
  source: sourceArg >= 0 ? 'local Fumadocs export' : SOURCE,
  capturedAt: new Date().toISOString(), sha256, bytes: bytes.length,
};
await writeFile(metadataFile, JSON.stringify(metadata, null, 2));
for (const file of MODEL_FILES) {
  const target = resolve(root, 'public/models', REVISION, MODEL, file);
  if (!(await exists(target))) await download(`https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`, target);
}
// Serve the pinned runtime locally as well: queries need no external requests.
const ort = resolve(root, 'node_modules/onnxruntime-web/dist');
await mkdir(resolve(root, 'public/wasm'), { recursive: true });
for (const file of await readdir(ort)) {
  if (file.startsWith('ort-wasm-simd-threaded') && /\.(wasm|mjs)$/.test(file)) {
    await copyFile(resolve(ort, file), resolve(root, 'public/wasm', file));
  }
}
console.log(`Source SHA-256: ${sha256}\nReady. Run npm run index.`);
