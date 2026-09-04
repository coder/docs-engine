// Lay the single-version export out as the URL tree the router serves:
//   out/**                       -> .archive/<basePath>/**
//   out/_next/**, out/api/search -> .archive/<assetPrefix>/...
//   .archive/_publish.json       -> every file with its SHA-256 and content type
// Requires a completed build (out/ present) in single-version mode and
// DOCS_ENGINE_SHA (the docs-engine commit doing the build).
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPublishIndex, layoutPlan } from "./archive-layout-helpers.mjs";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./single-version.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const archiveDir = path.join(appDir, ".archive");

const single = singleVersionFromEnv(process.env);
if (!single) throw new Error("archive-layout: set DOCS_VERSION_ID; this layout is for single-version builds");
const engine = process.env.DOCS_ENGINE_SHA;
if (!engine) throw new Error("archive-layout: set DOCS_ENGINE_SHA to the docs-engine commit");
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const assetPrefix = versionAssetPrefix(single, basePath);

const exported = (await readdir(outDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(outDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();
if (exported.length === 0) throw new Error(`archive-layout: ${outDir} is empty; run the build first`);

const { moves } = layoutPlan({ basePath, assetPrefix, files: exported });
await rm(archiveDir, { recursive: true, force: true });
const entries = [];
for (const { from, to } of moves) {
  const source = path.join(outDir, ...from.split("/"));
  const dest = path.join(archiveDir, ...to.split("/"));
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(source, dest);
  const bytes = await readFile(source);
  entries.push({ path: to, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length });
}
const index = buildPublishIndex({ engine, entries });
await writeFile(path.join(archiveDir, "_publish.json"), `${JSON.stringify(index, null, 2)}\n`);
console.log(`[archive-layout] ${single.id}: ${entries.length} files under .archive/${assetPrefix ?? basePath ?? ""}`);
