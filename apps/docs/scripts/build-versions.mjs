// Build the site one version at a time and stitch the passes into out/.
//
// The monolithic `next build` compiles every version's MDX into one Turbopack
// graph, which needs more than 8 GB and is OOM-killed on a standard Vercel
// machine; one version at a time peaks near 6 GB. Each pass sees
// only its own content/<id> — the other versions' dirs and public/ are moved
// aside, so their collection slots compile empty — and exports just its own
// pages. To stitch, the first stage (in latest-last order) is renamed
// directly into out/ and the remaining stages are overlaid onto it — halving
// the peak disk footprint against copying every stage into a fresh out/ —
// then public/ is copied once.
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
import { versionUrlPrefix } from "@coder/docs-manifest/version-segment";
import { versionPrefix } from "@coder/docs-next/version-routing";
import { versions } from "../lib/versions.ts";
import { aliasPlainTextPaths, finishExport } from "./archive-layout-helpers.mjs";
import {
  clearNextDir,
  countPages,
  dirSize,
  holdPaths,
  nestExportedPages,
  nextBuildEnv,
  pathsToHold,
  restorePaths,
  unionInto,
} from "./build-helpers.mjs";
import { buildSemanticIndex } from "./semantic-index.mjs";
import { latestLastSyncOrder, slugManifestPath } from "./sync-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const stageDir = path.join(appDir, ".stage");
const holdDir = path.join(stageDir, ".hold");
const legacyHoldDir = path.join(stageDir, "hold");
const outDir = path.join(appDir, "out");
const nextBin = path.join(appDir, "node_modules", ".bin", "next");
const fumadocsMdxBin = path.join(appDir, "node_modules", ".bin", "fumadocs-mdx");

function run(bin, args, what, env = process.env) {
  const result = spawnSync(bin, args, { cwd: appDir, env, stdio: "inherit" });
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
const runNextBuild = () => run(nextBin, ["build"], "next build", nextBuildEnv(process.env));

async function isNonEmptyDir(dir) {
  try {
    return (await readdir(dir)).length > 0;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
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
const manifestInvalid = (detail) =>
  new Error(
    `${path.relative(appDir, manifestFile)} is missing or unparsable: run \`pnpm sync\` first (${detail})`,
  );
let manifest;
try {
  manifest = JSON.parse(await readFile(manifestFile, "utf8"));
} catch (error) {
  throw manifestInvalid(error.message);
}
if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
  throw manifestInvalid(
    `expected an object, got ${Array.isArray(manifest) ? "an array" : typeof manifest}`,
  );
}

// A manifest from a previous version list is worse than a missing one: it
// parses fine and the per-pass page assertion below would silently check
// each pass against the wrong (or a nonexistent) entry. Pin the two key sets
// equal rather than merely checking each version's key is present.
const manifestIds = new Set(Object.keys(manifest));
const versionIds = new Set(versions.map((version) => version.id));
const missingFromManifest = versions
  .map((version) => version.id)
  .filter((id) => !manifestIds.has(id));
const extraInManifest = [...manifestIds].filter((id) => !versionIds.has(id));
if (missingFromManifest.length > 0 || extraInManifest.length > 0) {
  const missingText = missingFromManifest.length > 0 ? missingFromManifest.join(", ") : "(none)";
  const extraText = extraInManifest.length > 0 ? extraInManifest.join(", ") : "(none)";
  throw new Error(
    `${path.relative(appDir, manifestFile)} does not match lib/versions.ts: missing from the manifest: ${missingText}; extra in the manifest: ${extraText}. Run \`pnpm sync\`.`,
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

// The stitch order and the shipped root files (404, _not-found, the search
// index) all assume exactly one latest version; lib/versions.ts is
// hand-written and not schema-validated, so a second (or missing) `latest`
// would silently ship the wrong version's root files instead of failing.
// A single-version build (the publisher) has nothing to stitch or overlay:
// its one version is trivially both the first and last pass, `latest` or
// not, so the ambiguity this guards against cannot arise.
if (versions.length > 1) {
  const latest = versions.filter((version) => version.latest);
  if (latest.length !== 1) {
    const ids = latest.length ? ` (${latest.map((version) => version.id).join(", ")})` : "";
    throw new Error(`exactly one version must be marked latest; found ${latest.length}${ids}`);
  }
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
    // costs memory and time rather than saving them. A single-version build
    // is one pass, so a cache found under .next/cache can only be this
    // version's own (the publisher restores one per version, never shared),
    // and it stays.
    await clearNextDir(path.join(appDir, ".next"), { keepCache: versions.length === 1 });
    await rm(outDir, { recursive: true, force: true });
    runNextBuild();
    // Next writes `<route>.html` without a trailing slash; publish it as `<route>/index.html`.
    await nestExportedPages(outDir);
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
      // A restored pass leaves its now-empty numbered hold directories
      // (.stage/.hold/0/, .stage/.hold/1/, …) behind; clear them so a later
      // failed pass never finds a stale one and trips the stranded-hold guard.
      await rm(holdDir, { recursive: true, force: true });
      await mkdir(holdDir, { recursive: true });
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

const stages = order.map((_, index) => path.join(stageDir, `pass-${index}`));
const stageBytes = await Promise.all(stages.map(dirSize));
const totalBytes = stageBytes.reduce((total, bytes) => total + bytes, 0);
console.log(
  `[build] stitching ${stages.length} stages (${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`,
);

// Halve the peak disk footprint: instead of copying every stage into a fresh
// out/ (a second full copy of the largest stage, on top of .stage/ itself),
// rename the first stage directly into out/ and overlay the rest onto it.
// unionInto's _next/ collision check still runs on every overlaid stage; only
// the first stage's own chunks are never compared, since nothing precedes them.
await rm(outDir, { recursive: true, force: true });
const [firstStage, ...remainingStages] = stages;
await rename(firstStage, outDir);
await unionInto(outDir, remainingStages);
await cp(path.join(appDir, "public"), outDir, { recursive: true, force: true });
await rm(stageDir, { recursive: true, force: true });

// Drop the root version's `v<id>` alias copies of the plain-text channel. The
// publisher's layout step already does this for a single-version archive;
// nothing did it here, so the stitched deployment carried a duplicate
// `llms.txt`, `llms-full.txt`, and root twin under a prefix whose page URLs
// all 404. Runs after the overlay, so it sees the final file set.
const latestId = versions.find((version) => version.latest)?.id;
if (latestId !== undefined) {
  const exported = (await readdir(outDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(outDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
    );
  const aliased = aliasPlainTextPaths(exported, latestId);
  for (const file of aliased) await rm(path.join(outDir, ...file.split("/")));
  if (aliased.length > 0) {
    // The alias prefix holds nothing else (the root version's pages are laid
    // out at the root), so the directory goes with its files.
    const alias = versionUrlPrefix(latestId);
    await rm(path.join(outDir, alias), { recursive: true, force: true });
    console.log(`[build] dropped ${aliased.length} alias plain-text file(s) under ${alias}/`);
  }
}

// Drop an absent product's llms files, then move every markdown twin from the
// staging directory the routes generate into to the page URL it is served at
// (`admin/users.md` beside `admin/users/`, `index.md` beside `index.html`).
// Runs last, on the final file set, so the alias drop above still sees the
// paths it knows.
const { dropped, relocated } = await finishExport(outDir);
if (dropped > 0) console.log(`[build] dropped ${dropped} llms file(s) of absent products`);
console.log(`[build] relocated ${relocated} markdown twin(s) to their page URLs`);

// Embeds the stitched api/search, before archive-layout moves it under the asset prefix.
if (process.env.DOCS_SEMANTIC_SEARCH === "1") await buildSemanticIndex(outDir);
console.log(`[build] stitched ${order.length} passes into out/`);
