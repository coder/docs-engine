// Build the semantic half of the hybrid search beside a static export's
// keyword index: embed every section of `<out>/api/search` with a pinned
// Model2Vec static model and write `<out>/api/search-semantic/`:
//
//   meta.json          vocabulary, pages, sections, and the two file names
//   tokens.<hash>.i8   int8 token embedding table (the query-time "model")
//   vectors.<hash>.i8  int8 section vectors, in meta.sections order
//
// It reads the final export, so it runs after the stitch and twin relocation
// (apps/docs calls `buildSemanticIndex` from build-versions.mjs; apps/offlinedocs
// runs this file after `next build`, the same way it runs relocate-twins.mjs).
// Both are gated on DOCS_SEMANTIC_SEARCH=1.
//
// The model files come from DOCS_SEARCH_MODEL_DIR when set (air-gapped
// builds), else a download cache under apps/docs/.cache; either way their
// bytes must match the pinned checksums.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEmbeddingModel,
  embedSections,
  quantize,
  sectionsFromExport,
} from "@coder/docs-next/semantic-search";

const MODEL = "minishlab/potion-base-8M";
const REVISION = "bf8b056651a2c21b8d2565580b8569da283cab23";
const SHA256 = {
  "vocab.txt": "1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c",
  "model.safetensors": "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2",
};

const cacheDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.cache/semantic-search",
  REVISION,
);
// The generated REST API reference is thousands of tiny schema and enum
// sections; its exact names are keyword territory, and as vectors they crowd
// out the prose pages. Keyword search still finds them.
const isEmbedded = (section) => !section.url.startsWith("/reference/api/");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function modelFile(name) {
  const local = path.join(process.env.DOCS_SEARCH_MODEL_DIR ?? cacheDir, name);
  let bytes = await readFile(local).catch(() => undefined);
  if (!bytes && !process.env.DOCS_SEARCH_MODEL_DIR) {
    const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${name}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`semantic-index: ${url} returned HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (sha256(bytes) === SHA256[name]) {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(local, bytes);
    }
  }
  if (!bytes) throw new Error(`semantic-index: ${local} is missing`);
  if (sha256(bytes) !== SHA256[name]) throw new Error(`semantic-index: ${name} checksum mismatch`);
  return bytes;
}

// safetensors: an 8-byte little-endian header length, a JSON header, then raw tensors.
function embeddingTable(bytes) {
  const headerLength = Number(bytes.readBigUInt64LE(0));
  const { embeddings } = JSON.parse(bytes.subarray(8, 8 + headerLength).toString("utf8"));
  if (embeddings?.dtype !== "F32") throw new Error("semantic-index: expected F32 embeddings");
  const [start, end] = embeddings.data_offsets.map((offset) => 8 + headerLength + offset);
  const table = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + end),
  );
  return { table, dims: embeddings.shape[1] };
}

async function writeHashed(dir, name, ext, bytes) {
  const file = `${name}.${sha256(bytes).slice(0, 16)}.${ext}`;
  await writeFile(path.join(dir, file), bytes);
  return file;
}

export async function buildSemanticIndex(outDir) {
  const started = performance.now();
  const exported = sectionsFromExport(
    JSON.parse(await readFile(path.join(outDir, "api/search"), "utf8")),
  );
  const { pages } = exported;
  const sections = exported.sections.filter(isEmbedded);
  const vocab = (await modelFile("vocab.txt")).toString("utf8").replace(/\n$/, "").split("\n");
  const { table, dims } = embeddingTable(await modelFile("model.safetensors"));
  const tokens = quantize(table);
  const model = createEmbeddingModel(vocab, tokens, dims);

  const vectors = quantize(embedSections(sections, model));

  const dir = path.join(outDir, "api/search-semantic");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const meta = {
    format: 1,
    model: `${MODEL}@${REVISION}`,
    dims,
    tokens: await writeHashed(dir, "tokens", "i8", tokens),
    vectors: await writeHashed(dir, "vectors", "i8", vectors),
    vocab,
    pages,
    sections: sections.map(({ text, ...section }) => section),
  };
  await writeFile(path.join(dir, "meta.json"), JSON.stringify(meta));
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(
    `[semantic-index] ${sections.length} sections over ${pages.length} pages in ${seconds}s`,
  );
}

if (
  process.argv[1] === fileURLToPath(import.meta.url) &&
  process.env.DOCS_SEMANTIC_SEARCH === "1"
) {
  await buildSemanticIndex(path.resolve(process.argv[2] ?? "out"));
}
