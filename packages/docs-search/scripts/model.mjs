import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { MODEL, MODEL_FILES, REVISION } from "../dist/config.js";

// These are the bytes at the pinned model revision, not a movable model tag.
// Validate a preseeded directory and downloads equally before ONNX loads them.
const SHA256 = {
  "config.json": "7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7",
  "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "special_tokens_map.json": "b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3",
  "vocab.txt": "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3",
  "onnx/model_quantized.onnx": "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
};

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function atomicWrite(target, bytes) {
  await mkdir(dirname(target), { recursive: true });
  const pending = `${target}.${process.pid}.tmp`;
  await writeFile(pending, bytes);
  await rename(pending, target);
}

/** A supplied modelDir is read-only and must already contain revision/model/files. */
export async function prepareModel({ cacheDir, modelDir }) {
  const base = resolve(modelDir ?? resolve(cacheDir, "models"));
  const files = [];
  for (const file of MODEL_FILES) {
    const target = resolve(base, REVISION, MODEL, file);
    let bytes;
    try {
      bytes = await readFile(target);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (modelDir) throw new Error(`Missing pinned search model file: ${target}`);
      const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`Search model download failed (${response.status}): ${url}`);
      bytes = Buffer.from(await response.arrayBuffer());
      if (sha256(bytes) !== SHA256[file]) throw new Error(`Search model checksum mismatch: ${file}`);
      await atomicWrite(target, bytes);
      console.log(`[search] downloaded ${file} (${(bytes.length / 1e6).toFixed(2)} MB)`);
    }
    if (sha256(bytes) !== SHA256[file]) throw new Error(`Search model checksum mismatch: ${target}`);
    files.push({ path: `${REVISION}/${MODEL}/${file}`, bytes });
  }
  return { base: `${resolve(base, REVISION)}/`, files };
}
