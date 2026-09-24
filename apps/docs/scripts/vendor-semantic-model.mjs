// Regenerates semantic-model/ from a local download of the pinned Hugging Face revision: vendor-semantic-model.mjs <dir>.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quantize } from "@coder/docs-next/semantic-search";

const MODEL = "minishlab/potion-base-8M";
const REVISION = "bf8b056651a2c21b8d2565580b8569da283cab23";
const SHA256 = {
  "vocab.txt": "1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c",
  "model.safetensors": "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2",
};
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../semantic-model");

async function modelFile(dir, name) {
  const bytes = await readFile(path.join(dir, name));
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== SHA256[name]) throw new Error(`${name} is not ${MODEL}@${REVISION}`);
  return bytes;
}

// safetensors: an 8-byte little-endian header length, a JSON header, then raw tensors.
function embeddingTable(bytes) {
  const headerLength = Number(bytes.readBigUInt64LE(0));
  const { embeddings } = JSON.parse(bytes.subarray(8, 8 + headerLength).toString("utf8"));
  if (embeddings?.dtype !== "F32") throw new Error("expected F32 embeddings");
  const [start, end] = embeddings.data_offsets.map((offset) => 8 + headerLength + offset);
  const table = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + end),
  );
  return { table, dims: embeddings.shape[1] };
}

const dir = process.argv[2];
if (!dir) throw new Error("usage: vendor-semantic-model.mjs <downloaded model dir>");
const vocab = await modelFile(dir, "vocab.txt");
const { table, dims } = embeddingTable(await modelFile(dir, "model.safetensors"));
await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, "vocab.txt"), vocab);
await writeFile(path.join(outDir, "tokens.i8"), quantize(table));
await writeFile(
  path.join(outDir, "model.json"),
  `${JSON.stringify({ model: `${MODEL}@${REVISION}`, dims }, null, 2)}\n`,
);
