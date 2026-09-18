import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { MODEL, REVISION } from "../dist/config.js";
import { prepareModel } from "./model.mjs";

test("preseeded model directories fail on missing or changed pinned bytes without a download", async () => {
  const modelDir = await mkdtemp(resolve(tmpdir(), "docs-search-model-"));
  try {
    await assert.rejects(prepareModel({ cacheDir: modelDir, modelDir }), /Missing pinned search model file/);
    const target = resolve(modelDir, REVISION, MODEL);
    await mkdir(target, { recursive: true });
    await writeFile(resolve(target, "config.json"), "{}");
    await assert.rejects(prepareModel({ cacheDir: modelDir, modelDir }), /checksum mismatch/);
  } finally {
    await rm(modelDir, { recursive: true, force: true });
  }
});
