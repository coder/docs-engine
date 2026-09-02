// Build the site one version at a time and stitch the passes into out/.
//
// The monolithic `next build` compiles every version's MDX into one Turbopack
// graph, which needs more than 8 GB and is OOM-killed on a standard Vercel
// machine; one version at a time peaks near 6 GB (DOCS-845). Each pass sees
// only its own content/<id> — the other versions' dirs and public/ are moved
// aside, so their collection slots compile empty — and exports just its own
// pages. The passes are then overlaid into out/ latest-last and public/ is
// copied once.
//
// Requires a completed sync (content/, public/, .generated/slug-manifest.json):
// under turbo the `sync` task runs first; `pnpm build` runs it via prebuild.
import { spawnSync } from "node:child_process";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { versions } from "../lib/versions.ts";
import { holdPaths, pathsToHold, restorePaths, unionInto } from "./build-helpers.mjs";
import { latestLastSyncOrder } from "./sync-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const stageDir = path.join(appDir, ".stage");
const holdDir = path.join(stageDir, "hold");
const outDir = path.join(appDir, "out");
const nextBin = path.join(appDir, "node_modules", ".bin", "next");
const fumadocsMdxBin = path.join(appDir, "node_modules", ".bin", "fumadocs-mdx");

function run(bin, args, what) {
  const result = spawnSync(bin, args, { cwd: appDir, env: process.env, stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`${what} exited with ${result.status ?? `signal ${result.signal}`}`);
  }
}

// fumadocs-mdx's Next plugin regenerates .source/ during `next build` but does
// not await it, so Turbopack can resolve against the previous pass's .source/
// whenever content/ changed in between. Regenerate synchronously first, so a
// pass's collections are exactly its content.
const regenerateSource = () => run(fumadocsMdxBin, [], "fumadocs-mdx");
const runNextBuild = () => run(nextBin, ["build"], "next build");

await rm(stageDir, { recursive: true, force: true });
await mkdir(holdDir, { recursive: true });

// Latest last: it is stitched last too, so its root files (404, _not-found,
// the search index) are the ones that ship.
const order = latestLastSyncOrder(versions);
for (const [index, version] of order.entries()) {
  const started = Date.now();
  console.log(`[build] pass ${index + 1}/${order.length}: ${version.id}`);
  const moved = await holdPaths(holdDir, pathsToHold(appDir, versions, version.id));
  try {
    regenerateSource();
    // A cold .next per pass: a warm Turbopack cache from a different graph
    // costs memory and time rather than saving them.
    await rm(path.join(appDir, ".next"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    runNextBuild();
    const stage = path.join(stageDir, version.id);
    await mkdir(path.dirname(stage), { recursive: true });
    await rename(outDir, stage);
  } finally {
    await restorePaths(moved);
  }
  console.log(`[build] pass ${version.id} done in ${Math.round((Date.now() - started) / 1000)}s`);
}

await rm(outDir, { recursive: true, force: true });
await unionInto(
  outDir,
  order.map((version) => path.join(stageDir, version.id)),
);
await cp(path.join(appDir, "public"), outDir, { recursive: true, force: true });
await rm(stageDir, { recursive: true, force: true });
console.log(`[build] stitched ${order.length} passes into out/`);
