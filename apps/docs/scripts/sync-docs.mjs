// Sync one docs tree per version into content/<id> + a shared public/ before
// `next build`.
//
//   DOCS_REPO set   — a git URL or path (a local coder/coder clone is fastest);
//                     each version's ref is loaded from one cached clone.
//   DOCS_REPO unset — a three-ref fixture git repo is generated on the fly
//                     (the git-refs test trick), so CI builds offline.
//
// The version list lives in lib/versions.ts and switches with DOCS_REPO so the
// refs always match the corpus being synced.
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  OPENAPI_MIN_LINE,
  clearOpenApi,
  rendersOpenApi,
  syncDocSource,
  withOpenApiReference,
  writeReleaseSchedule,
} from "@coder/docs-build";
import { parseReleaseSchedule, resolveVersionPipeline } from "@coder/docs-config";
import { versionBaseUrl } from "@coder/docs-next/version-routing";
import { SWAGGER_PATH, createGitRefsProvider, createLocalTreeProvider } from "@coder/docs-sources";
import { versions } from "../lib/versions.ts";
import {
  CODE_SERVER_ROUTE,
  CODER_EXTRA_RESERVED_ROUTES,
  codeServerFromEnv,
  codeServerRouteMap,
  codeServerRoutes,
  codeServerSyncOptions,
} from "./code-server-source.mjs";
import { assertPublishInputs, singleVersionFromEnv } from "./single-version.mjs";
import {
  assertDeployHasCorpus,
  buildSlugManifest,
  formatSyncIssue,
  githubBlobSourceLink,
  imageSizesPath,
  lastModifiedPath,
  latestLastSyncOrder,
  redactRepoUrl,
  releaseSchedulePath,
  slugManifestPath,
} from "./sync-helpers.mjs";
import { readVersionRedirects } from "./version-redirects.mjs";

const execFileAsync = promisify(execFile);
const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cacheDir = path.join(appDir, ".cache", "docs-clone");
const FIXTURE_OPENAPI_MIN_LINE = "0.2";

async function git(cwd, args, env) {
  await execFileAsync("git", args, { cwd, ...(env ? { env: { ...process.env, ...env } } : {}) });
}

// Build the offline fixture: one repo, three refs, each a slightly different
// copy of fixtures/docs so version switching is visible in the preview.
async function ensureFixtureRepo() {
  const repo = path.join(appDir, ".cache", "fixture-repo");
  await rm(repo, { recursive: true, force: true });
  await mkdir(repo, { recursive: true });
  await git(repo, ["init", "-b", "main"]);
  await git(repo, ["config", "user.email", "fixture@example.com"]);
  await git(repo, ["config", "user.name", "Fixture"]);
  await git(repo, ["config", "commit.gpgsign", "false"]);
  // Fixed commit dates, so the fixture sitemap's lastmods do not follow the clock.
  for (const [ref, marker, date] of [
    ["release/0.1", "v0.1", "2026-01-05T10:00:00Z"],
    ["release/0.2", "v0.2", "2026-02-05T10:00:00+01:00"],
    ["main", "main", "2026-03-05T10:00:00-05:00"],
  ]) {
    await cp(path.join(appDir, "fixtures", "docs"), path.join(repo, "docs"), { recursive: true });
    await writeFile(
      path.join(repo, "docs", "README.md"),
      `# About\n\nFixture corpus at **${marker}**.\n\nRefer to [administration](./admin/index.md), and see the ![logo](./images/logo.svg).\n`,
    );
    await mkdir(path.join(repo, "coderd", "apidoc"), { recursive: true });
    await cp(
      path.join(appDir, "fixtures", "openapi", "swagger.json"),
      path.join(repo, "coderd", "apidoc", "swagger.json"),
    );
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "-m", `docs at ${marker}`, "--allow-empty"], {
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    });
    if (ref !== "main") await git(repo, ["branch", ref]);
  }
  return repo;
}

// A deploy must never silently publish the fixture corpus.
assertDeployHasCorpus(process.env);
// Nor must the publisher, whose single-version environment can be stripped
// by a build tool (Turborepo's strict env mode) it does not itself control.
assertPublishInputs(process.env);

const single = singleVersionFromEnv(process.env);
let provider;
if (single) {
  const docsRoot = process.env.DOCS_ROOT;
  if (!docsRoot) {
    throw new Error(
      "single-version mode (DOCS_VERSION_ID) needs DOCS_ROOT, the docs/ tree to sync",
    );
  }
  // Fail before the build, not after it, when this commit's redirects are invalid.
  await readVersionRedirects(docsRoot);
  provider = createLocalTreeProvider({
    docsRoot,
    version: single,
    lastModified: true,
    apiDocument: SWAGGER_PATH,
  });
  console.log(`[sync] corpus: local tree at ${docsRoot} as version ${single.id} (${single.ref})`);
} else {
  const repo = process.env.DOCS_REPO ?? (await ensureFixtureRepo());
  console.log(
    `[sync] corpus: git ${redactRepoUrl(repo)} (${versions.map((v) => v.ref).join(", ")})`,
  );
  provider = createGitRefsProvider({
    repo,
    versions,
    cacheDir,
    lastModified: true,
    apiDocument: SWAGGER_PATH,
  });
}
// The fixture's 0.2 renders the generated reference and its 0.1 keeps Markdown, as 2.24 and 2.23 do.
const usesFixture = !single && !process.env.DOCS_REPO;
const openApiMinLine = usesFixture ? FIXTURE_OPENAPI_MIN_LINE : OPENAPI_MIN_LINE;

// Start from an empty content/ so switching between the fixture and a real
// corpus never leaves a stale version directory behind. Clear the slug
// manifest too, so a sync that fails partway through cannot leave a stale
// one for a later build to trust.
await rm(path.join(appDir, "content"), { recursive: true, force: true });
await rm(slugManifestPath(appDir), { force: true });
await rm(imageSizesPath(appDir), { force: true });
await rm(lastModifiedPath(appDir), { force: true });
await rm(releaseSchedulePath(appDir), { force: true });
await clearOpenApi(appDir);

// Latest syncs last. Each version's images are copied under its own URL
// prefix in public/ (refer to syncDocSource's baseUrl), so no version's
// images overwrite another's.
const slugEntries = [];
const imageSizes = {};
const lastModified = {};
// Only the latest version carries the code-server docs.
const codeServer = codeServerFromEnv(process.env);
if (codeServer && !versions.some((version) => version.latest)) {
  throw new Error("DOCS_CODE_SERVER_ROOT needs a latest version to hold the code-server docs");
}
for (const version of latestLastSyncOrder(versions)) {
  // Living refs build strict; unpatchable historical releases build lenient
  // with every defect printed. Refer to resolveVersionPipeline.
  const { strict } = resolveVersionPipeline(version);
  const withCodeServer = Boolean(codeServer && version.latest);
  let result;
  let codeServerResult;
  try {
    let source = await provider.loadVersion(version);
    if (rendersOpenApi(version, process.env, openApiMinLine)) {
      source = await withOpenApiReference(appDir, version, source, source.apiDocument, {
        required: process.env.DOCS_PUBLISH === "1",
      });
    }
    result = await syncDocSource(source, {
      contentDir: path.join(appDir, "content", version.id),
      publicDir: path.join(appDir, "public"),
      baseUrl: versionBaseUrl(version),
      rootTitle: "Home",
      strict,
      sourceLink: githubBlobSourceLink(
        process.env.DOCS_REPO ?? process.env.DOCS_SOURCE_REPO,
        version.ref,
      ),
      ...(withCodeServer ? { extraReservedRoutes: CODER_EXTRA_RESERVED_ROUTES } : {}),
    });
    if (withCodeServer) {
      const csVersion = { ...version, id: CODE_SERVER_ROUTE, ref: codeServer.ref };
      const csSource = await createLocalTreeProvider({
        docsRoot: codeServer.docsRoot,
        version: csVersion,
        lastModified: true,
      }).loadVersion(csVersion);
      codeServerResult = await syncDocSource(csSource, {
        contentDir: path.join(appDir, "content", version.id, CODE_SERVER_ROUTE),
        publicDir: path.join(appDir, "public"),
        strict,
        sourceLink: githubBlobSourceLink(codeServer.repo, codeServer.ref),
        ...codeServerSyncOptions(version),
      });
    }
  } catch (error) {
    console.error(`[sync] ${version.id} (${version.ref}) failed`);
    throw error;
  }
  slugEntries.push({
    id: version.id,
    pages: [...result.pages, ...(codeServerResult ? codeServerRoutes(codeServerResult.pages) : [])],
  });
  Object.assign(imageSizes, result.imageSizes, codeServerResult?.imageSizes);
  lastModified[version.id] = {
    ...result.lastModified,
    ...(codeServerResult ? codeServerRouteMap(codeServerResult.lastModified) : {}),
  };
  console.log(
    `[sync] ${version.id}: ${result.pagesWritten} pages (${Object.keys(result.lastModified).length} dated), ${result.imagesCopied} images${strict ? "" : " (lenient)"}`,
  );
  for (const [group, entries] of Object.entries(result.issues)) {
    for (const entry of entries) {
      console.warn(formatSyncIssue(version.id, group, entry));
    }
  }
  if (codeServerResult) {
    console.log(
      `[sync] ${CODE_SERVER_ROUTE}: ${codeServerResult.pagesWritten} pages, ${codeServerResult.imagesCopied} images, under ${version.id}`,
    );
    for (const [group, entries] of Object.entries(codeServerResult.issues)) {
      for (const entry of entries) {
        console.warn(formatSyncIssue(CODE_SERVER_ROUTE, group, entry));
      }
    }
  }
}

// Cross-version slug manifest: lib/sources.ts answers "does version X have
// page Y" from this file instead of from X's compiled collection, so a
// per-version build pass (which compiles one version's content) still
// resolves same-page switcher targets for every other version.
const manifestFile = slugManifestPath(appDir);
await mkdir(path.dirname(manifestFile), { recursive: true });
await writeFile(manifestFile, `${JSON.stringify(buildSlugManifest(slugEntries), null, 2)}\n`);
await writeFile(imageSizesPath(appDir), `${JSON.stringify(imageSizes)}\n`);
await writeFile(lastModifiedPath(appDir), `${JSON.stringify(lastModified)}\n`);

// The fixture corpus renders the committed schedule, so CI needs no network;
// a publish must not ship the Releases page without its table.
const fixtureCorpus = !single && !process.env.DOCS_REPO;
// A schedule fetched earlier by a step that held the token, so the build that
// compiles the corpus never needs one.
const scheduleFile = process.env.DOCS_RELEASE_SCHEDULE_FILE;
const schedule = await writeReleaseSchedule({
  outFile: releaseSchedulePath(appDir),
  token: process.env.DOCS_GITHUB_TOKEN || undefined,
  required: process.env.DOCS_PUBLISH === "1",
  schedule: scheduleFile
    ? parseReleaseSchedule(JSON.parse(await readFile(scheduleFile, "utf8")))
    : fixtureCorpus
      ? parseReleaseSchedule(
          JSON.parse(
            await readFile(path.join(appDir, "fixtures", "release-schedule.json"), "utf8"),
          ),
        )
      : undefined,
});
console.log(`[sync] release schedule: ${schedule ? schedule.generatedAt : "unavailable"}`);

// The favicon files and the supergraphic screenshot backdrops ship in
// @coder/docs-theme (the root layout references the favicons via
// coderFaviconIcons; brand.css references /brand/screenshot-bg-*.webp); copy
// them beside the synced images so they serve from the site root.
const themeAssets = path.dirname(
  path.dirname(
    fileURLToPath(import.meta.resolve("@coder/docs-theme/assets/favicons/favicon-light.svg")),
  ),
);
await cp(path.join(themeAssets, "favicons"), path.join(appDir, "public"), { recursive: true });
await cp(path.join(themeAssets, "brand"), path.join(appDir, "public", "brand"), {
  recursive: true,
});
