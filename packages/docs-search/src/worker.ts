import { env, pipeline } from "@huggingface/transformers";
import { DIMENSIONS, MODEL, REVISION } from "./config.js";
import {
  createKeywordIndex,
  createVectorIndex,
  fuseResults,
  keywordSearch,
  vectorSearch,
} from "./core.js";
import type { SearchChunk, VectorIndex } from "./core.js";

interface Manifest {
  format: number;
  model: string;
  revision: string;
  dimensions: number;
  sourceSha256: string;
  chunks: string;
  vectors: string;
  modelBase: string;
  wasmBase: string;
}
type Extractor = Awaited<ReturnType<typeof createExtractor>>;
let keyword: ReturnType<typeof createKeywordIndex> | undefined;
let semantic: { index: VectorIndex; extractor: Extractor } | undefined;
let queue = Promise.resolve();
let latest = 0;
let initializing = false;
const send = (value: object) => globalThis.postMessage(value);
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function bytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Search asset returned HTTP ${response.status}`);
  return response.arrayBuffer();
}
function parse<T>(data: ArrayBuffer): T {
  return JSON.parse(new TextDecoder().decode(data)) as T;
}
async function hash(data: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
function asset(path: string, manifestUrl: string): string {
  const base = new URL(".", manifestUrl);
  const result = new URL(path, base);
  if (result.origin !== base.origin || !result.pathname.startsWith(base.pathname))
    throw new Error("Invalid search asset URL");
  return result.href;
}
async function createExtractor() {
  return pipeline("feature-extraction", MODEL, { revision: REVISION, dtype: "q8", device: "wasm" });
}
async function initialize(searchUrl: string, manifestUrl: string) {
  if (initializing) return;
  initializing = true;
  let source: ArrayBuffer;
  try {
    source = await bytes(searchUrl);
    keyword = createKeywordIndex(parse(source));
    send({ type: "ready" });
  } catch (error) {
    send({ type: "error", scope: "keyword", message: errorMessage(error) });
    return;
  }
  try {
    const manifest = parse<Manifest>(await bytes(manifestUrl));
    if (
      manifest.format !== 1 ||
      manifest.model !== MODEL ||
      manifest.revision !== REVISION ||
      manifest.dimensions !== DIMENSIONS ||
      (await hash(source)) !== manifest.sourceSha256
    ) {
      throw new Error("Search model and source snapshot differ");
    }
    const [chunkBytes, vectorBytes] = await Promise.all([
      bytes(asset(manifest.chunks, manifestUrl)),
      bytes(asset(manifest.vectors, manifestUrl)),
    ]);
    const index = createVectorIndex(parse<SearchChunk[]>(chunkBytes), vectorBytes);
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = asset(manifest.modelBase, manifestUrl);
    const wasm = env.backends.onnx.wasm;
    if (!wasm) throw new Error("WebAssembly inference is unavailable");
    wasm.wasmPaths = asset(manifest.wasmBase, manifestUrl);
    wasm.numThreads = 1;
    const extractor = await createExtractor();
    semantic = { index, extractor };
    send({ type: "semantic-ready" });
  } catch (error) {
    send({ type: "error", scope: "semantic", message: errorMessage(error) });
  }
}

globalThis.onmessage = (event: MessageEvent) => {
  const data = event.data;
  if (data.type === "init") {
    void initialize(data.searchUrl, data.manifestUrl);
    return;
  }
  if (data.type !== "search" || typeof data.id !== "number" || typeof data.query !== "string")
    return;
  latest = data.id;
  const query = data.query.trim().slice(0, 500);
  queue = queue
    .then(async () => {
      if (data.id !== latest || !keyword) return;
      const lexical = await keywordSearch(keyword, query);
      if (data.id !== latest) return;
      send({ type: "results", id: data.id, mode: "keyword", results: lexical });
      if (!semantic || !query) return;
      try {
        const output = await semantic.extractor(query, { pooling: "mean", normalize: true });
        if (data.id !== latest) return;
        const results = fuseResults(
          lexical,
          vectorSearch(semantic.index, Array.from(output.data, Number)),
        );
        send({ type: "results", id: data.id, mode: "hybrid", results });
      } catch (error) {
        send({ type: "error", scope: "semantic", message: errorMessage(error) });
      }
    })
    .catch((error) => send({ type: "error", scope: "keyword", message: errorMessage(error) }));
};
