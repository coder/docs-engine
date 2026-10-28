import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createCorpusEmbeddingModel,
  createEmbeddingModel,
  embedSections,
  quantize,
  sectionsFromExport,
} from "@coder/docs-next/semantic-search";
import { createSearchAPI } from "fumadocs-core/search/server";
import { buildSemanticIndex } from "./semantic-index.mjs";

test("the published token table and section vectors use the same corpus weights", async (t) => {
  const out = await mkdtemp(path.join(os.tmpdir(), "weighted-search-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const api = createSearchAPI("advanced", {
    indexes: [
      {
        id: "/login",
        url: "/login",
        title: "Login",
        structuredData: {
          headings: [],
          contents: [{ content: "Log in to your Coder deployment." }],
        },
      },
      {
        id: "/sessions",
        url: "/sessions",
        title: "Session tokens",
        structuredData: {
          headings: [{ id: "expiration", content: "Token expiration" }],
          contents: [
            {
              heading: "expiration",
              content: "The login session expires after its configured lifetime.",
            },
          ],
        },
      },
    ],
  });
  const raw = await (await api.staticGET()).text();
  await mkdir(path.join(out, "api"));
  await writeFile(path.join(out, "api/search"), raw);
  await buildSemanticIndex(out);
  const metaDir = path.join(out, "api/search-semantic");
  const meta = JSON.parse(await readFile(path.join(metaDir, "meta.json"), "utf8"));
  const tokens = new Int8Array(await readFile(path.resolve(metaDir, meta.tokens)));
  const vectors = new Int8Array(await readFile(path.resolve(metaDir, meta.vectors)));
  const vendor = new Int8Array(
    await readFile(fileURLToPath(new URL("../semantic-model/tokens.i8", import.meta.url))),
  );
  const { sections } = sectionsFromExport(JSON.parse(raw));
  const weighted = createCorpusEmbeddingModel(
    sections,
    createEmbeddingModel(meta.vocab, vendor, meta.dims),
  );
  assert.notDeepEqual(tokens, vendor);
  assert.deepEqual(tokens, weighted.table);
  assert.deepEqual(
    vectors,
    quantize(embedSections(sections, createEmbeddingModel(meta.vocab, tokens, meta.dims))),
  );
});
