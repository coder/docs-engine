// Lay the single-version export out as the URL tree the router serves:
//   out/**                       -> .archive/<basePath>/**
//   out/_next/**, out/api/search -> .archive/<assetPrefix>/...
//   .archive/_redirects.json     -> the version's own redirects, from DOCS_ROOT/redirects.json
//   .archive/_publish.json       -> every file with its SHA-256 and content type
// Requires a completed build (out/ present) in single-version mode and
// DOCS_ENGINE_SHA (the docs-engine commit doing the build).
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_REDIRECTS_KEY } from "@coder/docs-manifest";
import {
  assertSingleVersionSynced,
  buildPublishIndex,
  layoutPlan,
} from "./archive-layout-helpers.mjs";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./single-version.mjs";
import { slugManifestPath } from "./sync-helpers.mjs";
import { readVersionRedirects } from "./version-redirects.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const archiveDir = path.join(appDir, ".archive");

const single = singleVersionFromEnv(process.env);
if (!single)
  throw new Error("archive-layout: set DOCS_VERSION_ID; this layout is for single-version builds");
const engine = process.env.DOCS_ENGINE_SHA;
if (!engine) throw new Error("archive-layout: set DOCS_ENGINE_SHA to the docs-engine commit");
// The sync that produced out/ must have synced exactly this one version: if
// an upstream build task silently fell back to the multi-version fixture
// corpus, the slug manifest it wrote carries more than
// one key and this refuses to lay that corpus out as the requested version.
const slugManifest = JSON.parse(await readFile(slugManifestPath(appDir), "utf8"));
assertSingleVersionSynced(slugManifest, single.id);
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const assetPrefix = versionAssetPrefix(single, basePath);

const exported = (await readdir(outDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) =>
    path.relative(outDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
  )
  .toSorted();
if (exported.length === 0)
  throw new Error(`archive-layout: ${outDir} is empty; run the build first`);

const { moves, dropped } = layoutPlan({ basePath, assetPrefix, files: exported });
await rm(archiveDir, { recursive: true, force: true });
const entries = [];
for (const { from, to } of moves) {
  const source = path.join(outDir, ...from.split("/"));
  const dest = path.join(archiveDir, ...to.split("/"));
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(source, dest);
  const bytes = await readFile(source);
  entries.push({
    path: to,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  });
}
const docsRoot = process.env.DOCS_ROOT;
if (!docsRoot) throw new Error("archive-layout: set DOCS_ROOT to the docs/ tree that was built");
const redirects = await readVersionRedirects(docsRoot);
const redirectsBytes = Buffer.from(redirects.body);
await writeFile(path.join(archiveDir, VERSION_REDIRECTS_KEY), redirectsBytes);
entries.push({
  path: VERSION_REDIRECTS_KEY,
  sha256: createHash("sha256").update(redirectsBytes).digest("hex"),
  bytes: redirectsBytes.length,
});
const index = buildPublishIndex({ engine, entries });
await writeFile(path.join(archiveDir, "_publish.json"), `${JSON.stringify(index, null, 2)}\n`);
const laidOutUnder = (assetPrefix ?? basePath ?? "").replace(/^\/+/, "");
console.log(
  `[archive-layout] ${single.id}: ${redirects.count} redirect rule(s) in ${VERSION_REDIRECTS_KEY}`,
);
console.log(
  `[archive-layout] ${single.id}: ${entries.length} files under ${laidOutUnder ? `.archive/${laidOutUnder}` : ".archive"}`,
);
if (dropped.length > 0)
  console.log(
    `[archive-layout] ${single.id}: dropped ${dropped.length} plain-text file(s) belonging to another version: ${dropped.join(", ")}`,
  );
