import { createHash } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { env, pipeline } from "@huggingface/transformers";
import { DIMENSIONS, MODEL, REVISION } from "../dist/config.js";
import { chunkSections, sectionsFromExport } from "./chunks.mjs";
import { atomicWrite, prepareModel, sha256 } from "./model.mjs";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const validVector = (value) => Array.isArray(value) && value.length === DIMENSIONS && value.every(Number.isFinite);

async function publishFiles(outDir, files, directory = "") {
  const digest = createHash("sha256");
  for (const file of files) digest.update(file.path).update("\0").update(file.bytes).update("\0");
  const base = `immutable/${digest.digest("hex")}/${directory}`;
  for (const file of files) await atomicWrite(resolve(outDir, base, file.path), file.bytes);
  return base;
}

async function browserAssets(outDir, modelFiles) {
  // Browser conditions exclude onnxruntime-node/native libraries. The worker
  // bundle contains trusted engine code only: corpus text stays in JSON/f32.
  const bundled = await build({
    entryPoints: [resolve(packageDir, "src/worker.ts")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    target: "es2022",
    minify: true,
    legalComments: "inline",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const workerBase = await publishFiles(outDir, [{ path: "worker.js", bytes: bundled.outputFiles[0].contents }]);
  const transformerRequire = createRequire(import.meta.resolve("@huggingface/transformers"));
  const runtimeDist = dirname(transformerRequire.resolve("onnxruntime-web"));
  const runtimeNames = (await readdir(runtimeDist))
    .filter((file) => file.startsWith("ort-wasm-simd-threaded") && /\.(wasm|mjs)$/.test(file))
    .sort();
  if (!runtimeNames.some((file) => file.endsWith(".wasm"))) throw new Error("Missing ONNX browser WebAssembly runtime");
  const runtimeFiles = await Promise.all(runtimeNames.map(async (path) => ({ path, bytes: await readFile(resolve(runtimeDist, path)) })));
  const wasmBase = await publishFiles(outDir, runtimeFiles, "wasm/");
  const modelBase = await publishFiles(outDir, modelFiles, "models/");
  return { worker: `${workerBase}worker.js`, wasmBase, modelBase: `${modelBase}${REVISION}/` };
}

/** Build once from the exact api/search bytes the site will publish. */
export async function buildSemanticSearch({ searchFile, outDir, cacheDir, modelDir } = {}) {
  if (!searchFile || !outDir) throw new Error("buildSemanticSearch requires searchFile and outDir");
  cacheDir = resolve(cacheDir ?? process.env.DOCS_SEARCH_CACHE_DIR ?? resolve(packageDir, ".cache"));
  modelDir ??= process.env.DOCS_SEARCH_MODEL_DIR;
  outDir = resolve(outDir);
  const started = performance.now();
  const sourceBytes = await readFile(searchFile);
  const sections = sectionsFromExport(JSON.parse(sourceBytes));
  await mkdir(cacheDir, { recursive: true });
  const model = await prepareModel({ cacheDir, modelDir });
  env.allowRemoteModels = false;
  env.localModelPath = model.base;
  const extractor = await pipeline("feature-extraction", MODEL, { revision: REVISION, dtype: "q8", device: "cpu" });
  let chunks;
  let vectorBytes;
  let newlyEmbedded = 0;
  try {
    chunks = chunkSections(sections, extractor.tokenizer);
    if (chunks.length === 0) throw new Error("The search export contains no indexable sections");
    const matrix = new Float32Array(chunks.length * DIMENSIONS);
    const cachePath = resolve(cacheDir, "embeddings.json");
    const loaded = await readFile(cachePath, "utf8").then(JSON.parse, () => ({}));
    const cache = loaded && typeof loaded === "object" && !Array.isArray(loaded) ? loaded : {};
    const keyFor = (chunk) => sha256(`${MODEL}:${REVISION}:q8:mean:normalized:v1:${chunk.embeddingText}`);
    let dirty = false;
    for (let i = 0; i < chunks.length; i += 16) {
      const batch = chunks.slice(i, i + 16);
      const missing = batch.filter((chunk) => !validVector(cache[keyFor(chunk)]));
      if (missing.length) {
        const output = await extractor(missing.map((chunk) => chunk.embeddingText), { pooling: "mean", normalize: true });
        const rows = output.tolist();
        missing.forEach((chunk, index) => { cache[keyFor(chunk)] = rows[index]; });
        newlyEmbedded += missing.length;
        dirty = true;
      }
      batch.forEach((chunk, index) => {
        const vector = cache[keyFor(chunk)];
        if (!validVector(vector)) throw new Error(`Invalid search vector: ${chunk.id}`);
        matrix.set(vector, (i + index) * DIMENSIONS);
      });
      if (i % 256 === 0) {
        console.log(`[search] ${Math.min(i + 16, chunks.length)}/${chunks.length} chunks (${newlyEmbedded} new)`);
        if (dirty) {
          await atomicWrite(cachePath, JSON.stringify(cache));
          dirty = false;
        }
      }
    }
    if (dirty) await atomicWrite(cachePath, JSON.stringify(cache));
    // Always encode little-endian, independent of the build machine.
    vectorBytes = Buffer.alloc(matrix.length * 4);
    matrix.forEach((value, index) => vectorBytes.writeFloatLE(value, index * 4));
  } finally {
    await extractor.dispose();
  }
  const metadata = chunks.map(({ embeddingText, ...chunk }) => chunk);
  const chunkBytes = Buffer.from(JSON.stringify(metadata));
  const indexBase = await publishFiles(outDir, [{ path: "chunks.json", bytes: chunkBytes }, { path: "vectors.f32", bytes: vectorBytes }]);
  const assets = await browserAssets(outDir, model.files);
  const manifest = {
    format: 1,
    model: MODEL,
    revision: REVISION,
    dimensions: DIMENSIONS,
    sourceSha256: sha256(sourceBytes),
    chunks: `${indexBase}chunks.json`,
    vectors: `${indexBase}vectors.f32`,
    ...assets,
  };
  // Publish the mutable pointer last; a failed rebuild leaves the previous
  // manifest and immutable files usable. No timestamps enter artifact hashes.
  await atomicWrite(resolve(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[search] ${chunks.length} chunks, ${newlyEmbedded} new embeddings, ${((performance.now() - started) / 1000).toFixed(1)}s`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [searchFile, outDir] = process.argv.slice(2);
  await buildSemanticSearch({ searchFile, outDir });
}
