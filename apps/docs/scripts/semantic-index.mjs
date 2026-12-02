// Writes <out>/api/search-semantic/ from <out>/api/search when DOCS_SEMANTIC_SEARCH=1; see ARCHITECTURE.md.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEmbeddingModel,
  createCorpusEmbeddingModel,
  embedSections,
  quantize,
  sectionsFromExport,
} from "@coder/docs-next/semantic-search";

// Vendored by vendor-semantic-model.mjs, so the build never downloads the model.
const modelDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../semantic-model");
// The REST API reference's thousands of schema sections crowd out prose; keyword search covers them.
const isEmbedded = (section) => !section.url.startsWith("/reference/api/");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The tables go under _next/static/ so the existing immutable-cache rules and asset prefix apply.
const TABLES = "_next/static/semantic-search";

async function writeHashed(outDir, name, bytes) {
  const file = `${TABLES}/${name}.${sha256(bytes).slice(0, 16)}.i8`;
  await writeFile(path.join(outDir, file), bytes);
  return `../../${file}`;
}

export async function buildSemanticIndex(outDir) {
  const started = performance.now();
  const exported = sectionsFromExport(
    JSON.parse(await readFile(path.join(outDir, "api/search"), "utf8")),
  );
  const { pages } = exported;
  const sections = exported.sections.filter(isEmbedded);
  const { model: name, dims } = JSON.parse(
    await readFile(path.join(modelDir, "model.json"), "utf8"),
  );
  const vocab = (await readFile(path.join(modelDir, "vocab.txt"), "utf8"))
    .replace(/\n$/, "")
    .split("\n");
  const tokens = new Int8Array(await readFile(path.join(modelDir, "tokens.i8")));
  const model = createCorpusEmbeddingModel(sections, createEmbeddingModel(vocab, tokens, dims));

  const vectors = quantize(embedSections(sections, model));

  const dir = path.join(outDir, "api/search-semantic");
  for (const stale of [dir, path.join(outDir, TABLES)]) {
    await rm(stale, { recursive: true, force: true });
    await mkdir(stale, { recursive: true });
  }
  const meta = {
    format: 1,
    model: name,
    dims,
    tokens: await writeHashed(outDir, "tokens", model.table),
    vectors: await writeHashed(outDir, "vectors", vectors),
    vocab,
    pages,
    sections: sections.map(({ text: _text, ...section }) => section),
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
