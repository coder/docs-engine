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
//
// Staging layout under .stage/: `.hold` is where the other versions' content
// and public/ are moved aside for the duration of a pass; each pass's export
// lands at `pass-<index>` (index into `order` below), never at a version id,
// so no id can collide with `.hold` or nest inside another stage (a version
// id may itself contain a slash).
import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { versionPrefix } from "@coder/docs-next/version-routing";
import { versions } from "../lib/versions.ts";
import { countPages, holdPaths, pathsToHold, restorePaths, unionInto } from "./build-helpers.mjs";
import { latestLastSyncOrder, slugManifestPath } from "./sync-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const stageDir = path.join(appDir, ".stage");
const holdDir = path.join(stageDir, ".hold");
const legacyHoldDir = path.join(stageDir, "hold");
const outDir = path.join(appDir, "out");
const nextBin = path.join(appDir, "node_modules", ".bin", "next");
const fumadocsMdxBin = path.join(appDir, "node_modules", ".bin", "fumadocs-mdx");

function run(bin, args, what) {
  const result = spawnSync(bin, args, { cwd: appDir, env: process.env, stdio: "inherit" });
  if (result.error) throw result.error;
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

async function isNonEmptyDir(dir) {
  try {
    return (await readdir(dir)).length > 0;
  } catch {
    return false;
  }
}

// Refuse to start over a stranded hold from an interrupted run: `.stage/.hold`
// (or `.stage/hold`, the pre-rekey name) still holding paths aside means the
// last build never restored content/ and public/, and blowing it away here
// would discard the only copy of that held content instead of the derived
// data it actually is.
for (const hold of [holdDir, legacyHoldDir]) {
  if (await isNonEmptyDir(hold)) {
    throw new Error(
      ".stage/.hold is not empty: a previous build was interrupted while other versions' content and public/ were held aside. " +
        "Run `pnpm sync` to regenerate them, then delete .stage/ and retry.",
    );
  }
}

// Fail fast on a missing or stale sync, before any pass runs: a per-pass page
// assertion below needs the manifest, and every pass needs content/<id>.
const manifestFile = slugManifestPath(appDir);
let manifest;
try {
  manifest = JSON.parse(await readFile(manifestFile, "utf8"));
} catch (error) {
  throw new Error(
    `${path.relative(appDir, manifestFile)} is missing or unparsable: run \`pnpm sync\` first (${error.message})`,
  );
}
const missingContent = [];
for (const version of versions) {
  try {
    await stat(path.join(appDir, "content", version.id));
  } catch {
    missingContent.push(version.id);
  }
}
if (missingContent.length > 0) {
  throw new Error(
    `content/ is missing for version(s) ${missingContent.join(", ")}: run \`pnpm sync\` first`,
  );
}

await rm(stageDir, { recursive: true, force: true });
await mkdir(holdDir, { recursive: true });

// Latest last: it is stitched last too, so its root files (404, _not-found,
// the search index) are the ones that ship.
const order = latestLastSyncOrder(versions);
for (const [index, version] of order.entries()) {
  const started = Date.now();
  console.log(`[build] pass ${index + 1}/${order.length}: ${version.id}`);
  const moved = await holdPaths(holdDir, pathsToHold(appDir, versions, version.id));
  const stage = path.join(stageDir, `pass-${index}`);
  let failure;
  let expected;
  let found;
  try {
    regenerateSource();
    // A cold .next per pass: a warm Turbopack cache from a different graph
    // costs memory and time rather than saving them.
    await rm(path.join(appDir, ".next"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    runNextBuild();
    await mkdir(path.dirname(stage), { recursive: true });
    await rename(outDir, stage);

    expected = manifest[version.id]?.length;
    if (expected === undefined) {
      throw new Error(`version ${version.id} is missing from the slug manifest`);
    }
    found = await countPages(stage, versionPrefix(version));
    if (found !== expected) {
      throw new Error(
        `pass ${version.id}: emitted ${found} pages but the slug manifest lists ${expected}`,
      );
    }
  } catch (error) {
    failure = error;
  } finally {
    try {
      await restorePaths(moved);
    } catch (restoreError) {
      if (failure) {
        console.error(`[build] restoring held paths also failed: ${restoreError.message}`);
      } else {
        failure = restoreError;
      }
    }
  }
  if (failure) throw failure;
  console.log(
    `[build] pass ${version.id}: ${found} pages (manifest ${expected}) done in ${Math.round((Date.now() - started) / 1000)}s`,
  );
}

await rm(outDir, { recursive: true, force: true });
await unionInto(
  outDir,
  order.map((_, index) => path.join(stageDir, `pass-${index}`)),
);
await cp(path.join(appDir, "public"), outDir, { recursive: true, force: true });
await rm(stageDir, { recursive: true, force: true });
console.log(`[build] stitched ${order.length} passes into out/`);
