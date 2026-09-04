# Per-version publishing S2: single-version build, archive, and publisher — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish one coder/coder ref (a release line, a tag, or `main`) as one immutable deployment in the archive project and point the manifest at it, within minutes of the push, without touching any other version.

**Architecture:** `apps/docs` gains a single-version mode selected by environment variables: one version, synced from a sparse checkout on disk, built with Next's `basePath` (`/beta-docs`) and a per-version `assetPrefix`, then laid out for the Build Output API with the version's assets and search index under its own prefix.
A GitHub Actions publisher in docs-engine (Depot 16 GB runner, approval-gated environment) resolves the ref, builds it, deploys it prebuilt to `coder-docs-versions`, verifies the deployment through the archive's protection bypass, anchors it with an alias so Vercel's retention policy can never delete it, and only then writes the manifest in one request and refreshes the public mirror of `/versions.json`.
Matrix workflows republish every line after engine changes and backfill the corpus; a trigger workflow for coder/coder dispatches the publisher on qualifying pushes.

**Tech Stack:** Node 22 ESM scripts with `node:test`, Next.js 16.3.4 static export, `@coder/docs-manifest` (S1), `@vercel/blob` 2.8.0, Vercel CLI 59.3.0 (`pull`, `deploy --prebuilt`, `alias set`), GitHub Actions (`workflow_call`, `workflow_dispatch`, `concurrency`), Depot runners.

**Spec:** `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`, section 3 (Single-version build and the publish pipeline), the `/versions.json` mirror paragraph in section 1, and "Sequencing and cutover".
S1 (`docs/superpowers/plans/2026-09-03-per-version-s1-manifest-router.md`, merged) supplies the manifest package and the router this plan feeds.

## Corrections to the spec that this plan applies

1. **Unlimited retention no longer exists on Vercel.** Since 15 October 2025 the longest project policy is 3 years (production and pre-production), defaults are 1 year and 180 days, and an expired deployment returns 410.
   Vercel never deletes a deployment that carries an alias.
   Ruling: the publisher assigns every version deployment a stable alias (`docs-line-2-36`, `docs-tag-2-36-4`, `docs-main`, under a domain the team controls) immediately after deploying, verifies the alias resolves, and writes the manifest only after that; the archive project's policy is set to the 3-year maximum as a second layer.
   The manifest keeps recording the immutable deployment URL; the alias exists only as a retention anchor and moves to the new deployment on a republish.
2. **The mirror is assembled from the store, not copied from the router.** The router sits behind Deployment Protection, so the publisher reads the store through the REST API, assembles the document with the same function the router uses, and uploads it; the bytes match the router's document except `generatedAt`.
3. **Sparse checkout replaces the blobless clone inside the provider.** The publisher checks out `docs/` at the resolved SHA with the sparse-checkout the preview workflow already uses and hands the tree to `apps/docs` through `DOCS_ROOT`; the git provider is not extended.
4. **Base path and asset layout.** A version built for the beta carries `basePath: "/beta-docs"`; Next's export writes files as if at the root, so the Build Output layout places them under `static/beta-docs/`, and the version's `_next/` and `api/search` under `static/beta-docs/@<id>/`, matching the `assetPrefix` and the router's routing rules from S1.
   The root (mainline) version keeps `_next/` and `api/search` under `static/beta-docs/`.
5. **Images stay shared.** Pages reference images root-absolutely (`/images/...`), so through the router they resolve to the mainline deployment; that is the stitched site's behaviour today and stays until per-version asset paths are decided.
   Every version deployment still ships its own `public/` under the base path so the mainline deployment is complete.

## Global Constraints

- Node 22, pnpm 10 workspace, Biome; scripts are ESM `.mjs` tested with `node --test`; no ticket IDs in committed files; commit trailer `Assisted-by: AI`; Markdown one sentence per line.
- Versions from the catalog: `next` 16.3.4, `react` 19.2.7, `zod` 4.4.3, `@vercel/global-config` 1.5.1; add `"@vercel/blob": 2.8.0` to the catalog in Task 4.
- Vercel CLI pinned at 59.3.0 (`VERCEL_CLI_VERSION`), run through `npx --yes "vercel@${VERCEL_CLI_VERSION}"` exactly as `docs-pr-preview.yml` does.
- Only refs of these shapes are ever published: `main`, `release/X.Y`, `vX.Y.Z`; anything else fails validation before checkout.
  A tag is published once; an existing `tag_<X-Y-Z>` item stops the run.
- The publisher builds exactly one version per run, on a 16 GB runner (`depot-ubuntu-22.04-4`), with `concurrency: publish-<ref>` and `cancel-in-progress: true` (newest wins).
- The manifest write is one `PATCH` carrying the version item, the `support` item every run, and `mainline` when the version is the root; it happens only after the deployment is verified and aliased.
- Manifest items are exactly the S1 shapes: line `{ id, label, ref, sha, deployment, publishedAt }`, tag `{ id, line, ref, sha, deployment, publishedAt, releasedAt?, releaseUrl? }`, dev `{ id: "main", ref: "main", sha, deployment, publishedAt }`; keys via `lineKey`, `tagKey`, `DEV_KEY`, `MAINLINE_KEY`, `SUPPORT_KEY`.
- Secrets never appear in logs: tokens travel in environment variables, `set -euo pipefail` everywhere, no `set -x`.
- The stitched production site (`coder-docs`) is untouched by every task; nothing here changes what a reader sees until cutover.

---

## File structure

```
apps/docs/
  scripts/single-version.mjs          singleVersionFromEnv, versionAssetPrefix, normalizeBasePath (pure)
  scripts/single-version.test.mjs
  lib/versions.ts                     realVersions export; single-version override
  next.config.mjs                     basePath and assetPrefix from env
  app/[[...slug]]/layout.tsx          search.from under the version prefix
  scripts/sync-docs.mjs               DOCS_ROOT single-version sync via createLocalTreeProvider
  scripts/build-output.mjs            Build Output API layout with base path and version prefix
  scripts/build-output-helpers.mjs    layoutPlan (pure) + re-exports of the offlinedocs helpers
  scripts/build-output-helpers.test.mjs
  scripts/single-version.e2e.mjs      fixture build in single-version mode, root and non-root
  scripts/publish/plan.mjs            ref -> publish plan JSON (kind, id, label, root, support, mainline)
  scripts/publish/plan.test.mjs
  scripts/publish/items.mjs           publish plan + deployment -> manifest items file
  scripts/publish/items.test.mjs
  scripts/publish/verify-deployment.mjs   fetch the deployed pages through the bypass header
  scripts/publish/mirror.mjs          assemble /versions.json from the store and upload to Blob
  scripts/publish/mirror.test.mjs
  package.json                        build:output, publish:* scripts
.github/workflows/publish-version.yml    the publisher (workflow_call + workflow_dispatch)
.github/workflows/republish-lines.yml    matrix over every line and main
.github/workflows/backfill-versions.yml  matrix over lines and tags from 2.9
docs/superpowers/upstream/coder-coder-docs-publish.yml   trigger workflow for coder/coder (not run here)
apps/docs/README.md                 single-version mode, publisher runbook, archive project stand-up
ARCHITECTURE.md                     public docs site paragraph
docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md   corrections 1-5
pnpm-workspace.yaml                 catalog: @vercel/blob
```

---

### Task 1: Single-version selection, base path, and asset prefix

**Files:**
- Create: `apps/docs/scripts/single-version.mjs`
- Modify: `apps/docs/lib/versions.ts`, `apps/docs/next.config.mjs`
- Test: `apps/docs/scripts/single-version.test.mjs`

**Interfaces:**
- Consumes: `DocVersion` (`id`, `label`, `ref`, `channel?`, `latest?`) from `@coder/docs-config`; `versionPrefix(version)` from `@coder/docs-next/version-routing` (returns `[]` for `latest`, otherwise `["@<id>"]`).
- Produces (all pure, from `single-version.mjs`):
  - `singleVersionFromEnv(env): DocVersion | undefined` reading `DOCS_VERSION_ID`, `DOCS_VERSION_LABEL`, `DOCS_VERSION_REF`, `DOCS_VERSION_CHANNEL`, `DOCS_VERSION_ROOT`.
  - `normalizeBasePath(value: string | undefined): string` (`""`, or `/x` with no trailing slash; throws otherwise).
  - `versionAssetPrefix(version, basePath): string | undefined` (`undefined` for the root version with no base path; `basePath` for the root version; `${basePath}/@<id>` otherwise).
  - `realVersions: DocVersion[]` exported from `lib/versions.ts` (the six-entry list, independent of env), alongside the existing `versions`.

Environment contract for a single-version build:

| Variable | Example | Meaning |
| --- | --- | --- |
| `DOCS_VERSION_ID` | `2.36`, `2.36.4`, `main` | The version id; presence selects single-version mode |
| `DOCS_VERSION_LABEL` | `v2.36` | Picker label; defaults to `v<id>` for lines and tags, `main` for main |
| `DOCS_VERSION_REF` | `release/2.36` | The coder/coder ref, recorded for source links |
| `DOCS_VERSION_CHANNEL` | `stable` | Optional; one of the `DocVersion` channels |
| `DOCS_VERSION_ROOT` | `1` | Set only for the mainline line: built at the root (`latest: true`) |
| `DOCS_BASE_PATH` | `/beta-docs` | Optional Next `basePath`; empty means none |
| `DOCS_ROOT` | `/work/content/docs` | The docs tree to sync (Task 2) |

- [ ] **Step 1: Write the failing tests**

`apps/docs/scripts/single-version.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./single-version.mjs";

test("no DOCS_VERSION_ID means no single version", () => {
  assert.equal(singleVersionFromEnv({}), undefined);
  assert.equal(singleVersionFromEnv({ DOCS_VERSION_ID: "" }), undefined);
});

test("a line, a tag, and main build from the environment", () => {
  assert.deepEqual(
    singleVersionFromEnv({ DOCS_VERSION_ID: "2.36", DOCS_VERSION_REF: "release/2.36", DOCS_VERSION_CHANNEL: "stable" }),
    { id: "2.36", label: "v2.36", ref: "release/2.36", channel: "stable" },
  );
  assert.deepEqual(
    singleVersionFromEnv({ DOCS_VERSION_ID: "2.36.4", DOCS_VERSION_REF: "v2.36.4" }),
    { id: "2.36.4", label: "v2.36.4", ref: "v2.36.4" },
  );
  assert.deepEqual(
    singleVersionFromEnv({ DOCS_VERSION_ID: "main", DOCS_VERSION_REF: "main" }),
    { id: "main", label: "main", ref: "main", channel: "development" },
  );
});

test("DOCS_VERSION_ROOT marks the mainline line as latest", () => {
  const version = singleVersionFromEnv({ DOCS_VERSION_ID: "2.37", DOCS_VERSION_REF: "release/2.37", DOCS_VERSION_ROOT: "1", DOCS_VERSION_CHANNEL: "mainline" });
  assert.equal(version?.latest, true);
  assert.equal(singleVersionFromEnv({ DOCS_VERSION_ID: "2.36", DOCS_VERSION_REF: "release/2.36" })?.latest, undefined);
});

test("an explicit label wins and bad inputs throw", () => {
  assert.equal(singleVersionFromEnv({ DOCS_VERSION_ID: "2.36", DOCS_VERSION_REF: "release/2.36", DOCS_VERSION_LABEL: "Coder 2.36" })?.label, "Coder 2.36");
  assert.throws(() => singleVersionFromEnv({ DOCS_VERSION_ID: "2.36" }), /DOCS_VERSION_REF/);
  assert.throws(() => singleVersionFromEnv({ DOCS_VERSION_ID: "release/2.36", DOCS_VERSION_REF: "x" }), /DOCS_VERSION_ID/);
  assert.throws(() => singleVersionFromEnv({ DOCS_VERSION_ID: "2.36", DOCS_VERSION_REF: "release/2.36", DOCS_VERSION_CHANNEL: "gold" }), /DOCS_VERSION_CHANNEL/);
});

test("normalizeBasePath accepts empty or a single leading-slash path", () => {
  assert.equal(normalizeBasePath(undefined), "");
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("/beta-docs"), "/beta-docs");
  assert.equal(normalizeBasePath("/beta-docs/"), "/beta-docs");
  assert.throws(() => normalizeBasePath("beta-docs"), /leading slash/);
  assert.throws(() => normalizeBasePath("/a//b"), /empty segment/);
});

test("the asset prefix carries the base path and, off the root, the version prefix", () => {
  const root = { id: "2.37", label: "v2.37", ref: "release/2.37", latest: true };
  const line = { id: "2.36", label: "v2.36", ref: "release/2.36" };
  assert.equal(versionAssetPrefix(root, ""), undefined);
  assert.equal(versionAssetPrefix(root, "/beta-docs"), "/beta-docs");
  assert.equal(versionAssetPrefix(line, ""), "/@2.36");
  assert.equal(versionAssetPrefix(line, "/beta-docs"), "/beta-docs/@2.36");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --test scripts/single-version.test.mjs`
Expected: FAIL, `Cannot find module './single-version.mjs'`.

- [ ] **Step 3: Implement the helper**

`apps/docs/scripts/single-version.mjs`:

```js
// Single-version mode: the publisher builds one coder/coder ref per run and
// describes it through the environment. Pure helpers, unit tested, shared by
// lib/versions.ts and next.config.mjs.
import { versionPrefix } from "@coder/docs-next/version-routing";

const ID_PATTERN = /^(\d+\.\d+(\.\d+)?|main)$/;
const CHANNELS = new Set(["mainline", "stable", "security", "esr", "development"]);

/**
 * The one version to build, from DOCS_VERSION_* variables, or undefined when
 * DOCS_VERSION_ID is unset (the normal multi-version build).
 * @param {Record<string, string | undefined>} env
 */
export function singleVersionFromEnv(env) {
  const id = env.DOCS_VERSION_ID;
  if (!id) return undefined;
  if (!ID_PATTERN.test(id)) throw new Error(`DOCS_VERSION_ID must be X.Y, X.Y.Z, or main: ${JSON.stringify(id)}`);
  const ref = env.DOCS_VERSION_REF;
  if (!ref) throw new Error("DOCS_VERSION_REF is required with DOCS_VERSION_ID");
  const version = {
    id,
    label: env.DOCS_VERSION_LABEL || (id === "main" ? "main" : `v${id}`),
    ref,
  };
  const channel = env.DOCS_VERSION_CHANNEL || (id === "main" ? "development" : undefined);
  if (channel !== undefined) {
    if (!CHANNELS.has(channel)) throw new Error(`DOCS_VERSION_CHANNEL must be one of ${[...CHANNELS].join(", ")}: ${JSON.stringify(channel)}`);
    version.channel = channel;
  }
  if (env.DOCS_VERSION_ROOT === "1") version.latest = true;
  return version;
}

/** "" or "/segment[/segment]" with no trailing slash; anything else throws. */
export function normalizeBasePath(value) {
  if (value === undefined || value === "") return "";
  if (!value.startsWith("/")) throw new Error(`DOCS_BASE_PATH needs a leading slash: ${value}`);
  const trimmed = value.endsWith("/") ? value.slice(0, -1) : value;
  if (trimmed.slice(1).split("/").some((segment) => segment === "")) {
    throw new Error(`DOCS_BASE_PATH has an empty segment: ${value}`);
  }
  return trimmed;
}

/**
 * Where Next must load this version's `_next/` assets from. The root version
 * keeps the default (or the base path); every other version prefixes its own
 * id so the router sends the request to that version's deployment.
 */
export function versionAssetPrefix(version, basePath) {
  const prefix = versionPrefix(version).map((segment) => `/${segment}`).join("");
  const combined = `${basePath}${prefix}`;
  return combined === "" ? undefined : combined;
}
```

- [ ] **Step 4: Wire `lib/versions.ts` and `next.config.mjs`**

Replace the export block at the bottom of `apps/docs/lib/versions.ts` with:

```ts
import { singleVersionFromEnv } from "../scripts/single-version.mjs";

// The deploy-config list, exported unscoped for the publisher, which derives
// the mainline id and the support matrix from it.
export const realVersions: DocVersion[] = real;

// Single-version mode (the publisher): DOCS_VERSION_ID selects exactly one
// version and the corpus arrives through DOCS_ROOT. Otherwise the list is the
// real one under DOCS_REPO or the fixture, scoped for Vercel previews.
const single = singleVersionFromEnv(process.env) as DocVersion | undefined;
export const versions: DocVersion[] = single
  ? [single]
  : scopeVersionsForEnv(process.env.DOCS_REPO ? real : fixture, process.env);
```

Move the `import` to the top of the file with the other imports.

`apps/docs/next.config.mjs`:

```js
import { createMDX } from "fumadocs-mdx/next";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./scripts/single-version.mjs";

const withMDX = createMDX();

// The publisher builds one version under an optional base path (/beta-docs
// for the beta). Next writes the export as if at the root; scripts/build-output.mjs
// lays it out under the base path and puts this version's _next/ under the
// asset prefix so the router routes asset requests to this deployment.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const assetPrefix = single ? versionAssetPrefix(single, basePath) : basePath || undefined;

export default withMDX({
  // A static, serverless bundle: no live search route, no ISR. `next build`
  // sets NODE_ENV=production, so builds always export; `next dev` stays a
  // normal dev server.
  output: process.env.NODE_ENV === "production" ? "export" : undefined,
  trailingSlash: true,
  images: { unoptimized: true },
  ...(basePath ? { basePath } : {}),
  ...(assetPrefix ? { assetPrefix } : {}),
});
```

- [ ] **Step 5: Run the tests, typecheck, lint**

Run: `cd apps/docs && node --test scripts/single-version.test.mjs && cd ../.. && pnpm --filter @coder/docs-site typecheck && pnpm --filter @coder/docs-site lint && pnpm --filter @coder/docs-site test`
Expected: 6 new tests pass; typecheck and lint clean; the existing app tests still pass (the multi-version path is unchanged when `DOCS_VERSION_ID` is unset).

- [ ] **Step 6: Commit**

```bash
git add apps/docs/scripts/single-version.mjs apps/docs/scripts/single-version.test.mjs apps/docs/lib/versions.ts apps/docs/next.config.mjs
git commit -m "feat(docs-site): single-version mode with base path and per-version asset prefix

Assisted-by: AI"
```

---

### Task 2: Single-version sync from a docs tree and per-version search

**Files:**
- Modify: `apps/docs/scripts/sync-docs.mjs`, `apps/docs/app/[[...slug]]/layout.tsx`
- Test: `apps/docs/scripts/sync-helpers.test.mjs` (extend) and the e2e in Task 3

**Interfaces:**
- Consumes: `singleVersionFromEnv`, `normalizeBasePath`, `versionAssetPrefix` (Task 1); `createLocalTreeProvider({ docsRoot, version })` from `@coder/docs-sources`; `syncDocSource` from `@coder/docs-build`; `DocsShell` `providerOptions.search.from` from `@coder/docs-next` (S1 embed seam).
- Produces: `sync-docs.mjs` honours `DOCS_ROOT` in single-version mode; the layout points the search client at `${assetPrefix ?? basePath}/api/search`.

- [ ] **Step 1: Extend the sync script**

In `apps/docs/scripts/sync-docs.mjs`, after `assertDeployHasCorpus(process.env);`, replace the provider construction so that single-version mode reads a tree on disk:

```js
import { createGitRefsProvider, createLocalTreeProvider } from "@coder/docs-sources";
import { singleVersionFromEnv } from "./single-version.mjs";

const single = singleVersionFromEnv(process.env);
let provider;
let repo;
if (single) {
  const docsRoot = process.env.DOCS_ROOT;
  if (!docsRoot) throw new Error("single-version mode (DOCS_VERSION_ID) needs DOCS_ROOT, the docs/ tree to sync");
  provider = createLocalTreeProvider({ docsRoot, version: single });
  console.log(`[sync] corpus: local tree at ${docsRoot} as version ${single.id} (${single.ref})`);
} else {
  repo = process.env.DOCS_REPO ?? (await ensureFixtureRepo());
  console.log(`[sync] corpus: git ${redactRepoUrl(repo)} (${versions.map((v) => v.ref).join(", ")})`);
  provider = createGitRefsProvider({ repo, versions, cacheDir });
}
```

Keep the rest of the loop unchanged: `versions` is the one-element list in single-version mode, `latestLastSyncOrder` returns it, `strict` is `Boolean(version.latest) || version.channel === "development"` (so the mainline line and `main` build strict, other lines and tags lenient, as today), and the slug manifest holds the one version.
`githubBlobSourceLink(process.env.DOCS_REPO, version.ref)` receives `undefined` for the repo in single-version mode; pass `process.env.DOCS_REPO ?? process.env.DOCS_SOURCE_REPO` and have the publisher set `DOCS_SOURCE_REPO=https://github.com/coder/coder` so source links keep working.

- [ ] **Step 2: Point search at the version's own index**

In `apps/docs/app/[[...slug]]/layout.tsx`, compute the search endpoint once at module scope and pass it to `DocsShell`:

```tsx
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "../../scripts/single-version.mjs";

// The static search index is emitted at api/search and, off the root, moved
// under this version's prefix by scripts/build-output.mjs so the router serves
// it from this deployment; the client must fetch the same path.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const searchFrom = `${(single && versionAssetPrefix(single, basePath)) ?? basePath}/api/search`;
```

and render `<DocsShell source={source} sidebarBanner={...} providerOptions={{ search: { from: searchFrom } }}>`.
If `DocsShell`'s prop for the embed seam is named differently on this branch, read `packages/docs-next/src/shell.tsx` and use the name it exports; the value must reach fumadocs' `search.options.api`.
The `basePath` is also the value to pass as the version switcher's `basePath` argument (`versionSwitcherOptions(..., basePath)`), so switcher links carry `/beta-docs` too.

- [ ] **Step 3: Add a unit test for the source-link fallback**

Append to `apps/docs/scripts/sync-helpers.test.mjs`:

```js
test("githubBlobSourceLink accepts the publisher's DOCS_SOURCE_REPO fallback", () => {
  const link = githubBlobSourceLink("https://github.com/coder/coder", "release/2.36");
  assert.ok(typeof link === "function" || typeof link === "string" || link === undefined);
});
```

Adjust the assertion to the helper's real return shape after reading `githubBlobSourceLink` in `sync-helpers.mjs`; the point is that a `https://github.com/coder/coder` repo and a `release/2.36` ref produce a blob link, and `undefined` repo produces no link.

- [ ] **Step 4: Run a single-version fixture sync by hand**

Run from `apps/docs`:

```bash
DOCS_VERSION_ID=0.1 DOCS_VERSION_REF=release/0.1 DOCS_ROOT=$PWD/fixtures/docs node --import tsx scripts/sync-docs.mjs
cat .generated/slug-manifest.json | head -5
```

Expected: `[sync] corpus: local tree at .../fixtures/docs as version 0.1 (release/0.1)`, one version synced, the slug manifest has a single `"0.1"` key.
Then run the normal `pnpm --filter @coder/docs-site sync` to confirm the multi-version path is unchanged.

- [ ] **Step 5: Typecheck, lint, test, commit**

Run: `pnpm --filter @coder/docs-site typecheck && pnpm --filter @coder/docs-site lint && pnpm --filter @coder/docs-site test`

```bash
git add apps/docs/scripts/sync-docs.mjs apps/docs/scripts/sync-helpers.test.mjs "apps/docs/app/[[...slug]]/layout.tsx"
git commit -m "feat(docs-site): sync one version from a docs tree and search its own index

Assisted-by: AI"
```

---

### Task 3: Build Output layout with base path and version prefix, plus the single-version e2e

**Files:**
- Create: `apps/docs/scripts/build-output.mjs`, `apps/docs/scripts/build-output-helpers.mjs`, `apps/docs/scripts/single-version.e2e.mjs`
- Modify: `apps/docs/package.json` (scripts `build:output`, `test:e2e:single`), `.github/workflows/ci.yml` (run the new e2e after the existing one)
- Test: `apps/docs/scripts/build-output-helpers.test.mjs`

**Interfaces:**
- Consumes: `buildOutputConfig({ headers, staticFiles })` and `staticOverrides(staticFiles)` from `../../offlinedocs/scripts/build-output-helpers.mjs` (S1/S4 code; import them by relative path exactly as `apps/docs/package.json`'s `csp:check` script already reaches into offlinedocs); `normalizeBasePath`, `singleVersionFromEnv`, `versionAssetPrefix` (Task 1).
- Produces: `layoutPlan({ basePath, assetPrefix, files }): { moves: { from: string; to: string }[] }` (pure), `build:output` writing `.vercel/output/{static,config.json}`.

Layout rule: every exported file `f` lands at `static${basePath}/f`, except that when `assetPrefix` differs from `basePath` (a non-root version) the files under `_next/` and the `api/search` file land at `static${assetPrefix}/_next/...` and `static${assetPrefix}/api/search`.
`config.json` routes are computed over the final relative file list (so the trailing-slash and index rules see the prefixed paths), and the search override sets `content-type: application/json` on the relocated index.

- [ ] **Step 1: Write the failing tests**

`apps/docs/scripts/build-output-helpers.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutPlan } from "./build-output-helpers.mjs";

const files = ["index.html", "admin/index.html", "admin/index.txt", "_next/static/chunks/a.js", "api/search", "images/logo.svg", "404.html"];

test("root version, no base path: files keep their paths", () => {
  const plan = layoutPlan({ basePath: "", assetPrefix: undefined, files });
  assert.deepEqual(plan.moves.map((m) => m.to), files);
});

test("root version under a base path: everything moves under it", () => {
  const plan = layoutPlan({ basePath: "/beta-docs", assetPrefix: "/beta-docs", files });
  assert.deepEqual(
    plan.moves.map((m) => m.to),
    files.map((f) => `beta-docs/${f}`),
  );
});

test("a non-root version puts _next and the search index under its own prefix", () => {
  const plan = layoutPlan({ basePath: "/beta-docs", assetPrefix: "/beta-docs/@2.36", files: ["@2.36/admin/index.html", "_next/static/chunks/a.js", "api/search", "images/logo.svg"] });
  assert.deepEqual(plan.moves, [
    { from: "@2.36/admin/index.html", to: "beta-docs/@2.36/admin/index.html" },
    { from: "_next/static/chunks/a.js", to: "beta-docs/@2.36/_next/static/chunks/a.js" },
    { from: "api/search", to: "beta-docs/@2.36/api/search" },
    { from: "images/logo.svg", to: "beta-docs/images/logo.svg" },
  ]);
});

test("without a base path a non-root version still prefixes its assets", () => {
  const plan = layoutPlan({ basePath: "", assetPrefix: "/@2.36", files: ["_next/x.js", "api/search", "@2.36/index.html"] });
  assert.deepEqual(plan.moves.map((m) => m.to), ["@2.36/_next/x.js", "@2.36/api/search", "@2.36/index.html"]);
});

test("two files cannot land on the same destination", () => {
  assert.throws(
    () => layoutPlan({ basePath: "", assetPrefix: "/@2.36", files: ["api/search", "@2.36/api/search"] }),
    /collide/,
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --test scripts/build-output-helpers.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the helpers and the script**

`apps/docs/scripts/build-output-helpers.mjs`:

```js
// Layout of a single-version export for the Build Output API. The offlinedocs
// helpers own the route/config generation; this module only decides where each
// exported file lands so the base path and the version's asset prefix match
// what next.config.mjs told Next to emit.
export { buildOutputConfig, staticOverrides } from "../../offlinedocs/scripts/build-output-helpers.mjs";

const stripLeadingSlash = (value) => value.replace(/^\/+/, "");

/**
 * @param {{ basePath: string; assetPrefix: string | undefined; files: string[] }} input
 *   `files` are export-relative paths with forward slashes.
 * @returns {{ moves: { from: string; to: string }[] }}
 */
export function layoutPlan({ basePath, assetPrefix, files }) {
  const baseDir = stripLeadingSlash(basePath);
  const assetDir = stripLeadingSlash(assetPrefix ?? basePath);
  const prefixed = assetDir !== baseDir;
  const join = (dir, file) => (dir ? `${dir}/${file}` : file);
  const moves = files.map((file) => {
    const isAsset = file === "_next" || file.startsWith("_next/") || file === "api/search";
    return { from: file, to: join(prefixed && isAsset ? assetDir : baseDir, file) };
  });
  const seen = new Set();
  for (const move of moves) {
    if (seen.has(move.to)) throw new Error(`two exported files collide at ${move.to}`);
    seen.add(move.to);
  }
  return { moves };
}
```

`apps/docs/scripts/build-output.mjs`:

```js
// Lay the single-version export out for `vercel deploy --prebuilt`:
//   out/**                     -> .vercel/output/static/<basePath>/**
//   out/_next/**, out/api/search -> .vercel/output/static/<assetPrefix>/...
//   vercel.json headers        -> .vercel/output/config.json routes
// Requires a completed build (out/ present) in single-version mode.
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOutputConfig, layoutPlan, staticOverrides } from "./build-output-helpers.mjs";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./single-version.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const outputDir = path.join(appDir, ".vercel", "output");
const staticDir = path.join(outputDir, "static");

const single = singleVersionFromEnv(process.env);
if (!single) throw new Error("build-output: set DOCS_VERSION_ID; this layout is for single-version builds");
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const assetPrefix = versionAssetPrefix(single, basePath);

const exported = (await readdir(outDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(outDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();
if (exported.length === 0) throw new Error(`build-output: ${outDir} is empty; run the build first`);

const { moves } = layoutPlan({ basePath, assetPrefix, files: exported });
await rm(outputDir, { recursive: true, force: true });
for (const { from, to } of moves) {
  const dest = path.join(staticDir, ...to.split("/"));
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(path.join(outDir, ...from.split("/")), dest);
}

const staticFiles = moves.map((move) => move.to).sort();
const vercelJson = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
const config = buildOutputConfig({ headers: vercelJson.headers ?? [], staticFiles });
config.overrides = { ...config.overrides, ...staticOverrides(staticFiles) };
await writeFile(path.join(outputDir, "config.json"), `${JSON.stringify(config, null, 2)}\n`);
console.log(`[build-output] ${single.id}: ${staticFiles.length} files under static/${assetPrefix ?? basePath ?? ""}, ${config.routes.length} routes`);
```

Read `apps/offlinedocs/scripts/build-output-helpers.mjs` before wiring `staticOverrides`: if `buildOutputConfig` already applies it internally (its return includes `overrides`), drop the extra merge line and keep only what produces one `content-type: application/json` override for the relocated `api/search`.
Confirm the `404.html` fallback route in `buildOutputConfig` still matches when the file sits under `beta-docs/404.html`; if it looks only for a root `404.html`, extend the helper with a `notFoundPath` option rather than duplicating the routes.

Add to `apps/docs/package.json` scripts: `"build:output": "node scripts/build-output.mjs"` and `"test:e2e:single": "node --import tsx scripts/single-version.e2e.mjs"`.

- [ ] **Step 4: Write the end-to-end check**

`apps/docs/scripts/single-version.e2e.mjs` builds the fixture twice in single-version mode and asserts the layout.
It mirrors `stitch-parity.e2e.mjs`'s style (spawn `sync`, `build`, `build:output` with an env, then inspect files):

```js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const run = (args, env) => {
  const result = spawnSync("pnpm", args, { cwd: appDir, env: { ...process.env, ...env }, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${args.join(" ")} failed`);
};
const exists = (p) => stat(p).then(() => true, () => false);
const listFiles = async (dir) =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));

async function buildSingle(env) {
  run(["run", "sync"], env);
  run(["exec", "next", "build"], env);
  run(["run", "build:output"], env);
  return path.join(appDir, ".vercel", "output");
}

const fixture = { DOCS_ROOT: path.join(appDir, "fixtures", "docs"), DOCS_SOURCE_REPO: "https://github.com/coder/coder" };

// Non-root line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.1", DOCS_VERSION_REF: "release/0.1", DOCS_VERSION_CHANNEL: "stable", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(path.join(out, "static"));
  assert.ok(files.includes("beta-docs/@0.1/admin/index.html"), "page under base path and version prefix");
  assert.ok(files.some((f) => f.startsWith("beta-docs/@0.1/_next/static/")), "_next under the version prefix");
  assert.ok(files.includes("beta-docs/@0.1/api/search"), "search index under the version prefix");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/_next/")), "no unprefixed _next");
  const html = await readFile(path.join(out, "static", "beta-docs", "@0.1", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/@0\.1\/_next\/static\//, "asset URLs carry the asset prefix");
  assert.doesNotMatch(html, /"\/_next\/static\//, "no root-relative asset URLs");
  assert.match(html, /\/beta-docs\/@0\.1\/api\/search/, "search client fetches the versioned index");
  const config = JSON.parse(await readFile(path.join(out, "config.json"), "utf8"));
  assert.equal(config.version, 3);
  assert.ok(Object.keys(config.overrides ?? {}).includes("beta-docs/@0.1/api/search"), "json content type on the index");
}

// Root (mainline) line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.2", DOCS_VERSION_REF: "release/0.2", DOCS_VERSION_CHANNEL: "mainline", DOCS_VERSION_ROOT: "1", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(path.join(out, "static"));
  assert.ok(files.includes("beta-docs/admin/index.html"), "root pages under the base path only");
  assert.ok(files.some((f) => f.startsWith("beta-docs/_next/static/")), "_next under the base path");
  assert.ok(files.includes("beta-docs/api/search"), "search index at the base path");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/@0.2/")), "no version prefix for the root version");
  const html = await readFile(path.join(out, "static", "beta-docs", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/_next\/static\//);
}

console.log("single-version e2e: ok");
```

If `pnpm exec next build` refuses to run without `prebuild` semantics, call the build the way `package.json`'s `build` script does (`node --import tsx scripts/build-versions.mjs`), which handles one version as a single pass.

- [ ] **Step 5: Run everything**

Run: `cd apps/docs && node --test scripts/build-output-helpers.test.mjs && pnpm run test:e2e:single && pnpm run lint && pnpm run typecheck`
Expected: 5 unit tests pass; the e2e prints `single-version e2e: ok`; lint and typecheck clean.
Then add a CI step after the existing `test:e2e`: `pnpm --filter @coder/docs-site test:e2e:single`.

- [ ] **Step 6: Commit**

```bash
git add apps/docs/scripts/build-output.mjs apps/docs/scripts/build-output-helpers.mjs apps/docs/scripts/build-output-helpers.test.mjs apps/docs/scripts/single-version.e2e.mjs apps/docs/package.json .github/workflows/ci.yml
git commit -m "feat(docs-site): Build Output layout for a single version under a base path and asset prefix

Assisted-by: AI"
```

---

### Task 4: Publisher helpers (plan, items, verification, mirror)

**Files:**
- Modify: `pnpm-workspace.yaml` (catalog `"@vercel/blob": 2.8.0`), `apps/docs/package.json` (dependency `@vercel/blob: catalog:`, `@coder/docs-manifest: workspace:*`; scripts `publish:plan`, `publish:items`, `publish:verify`, `publish:mirror`)
- Create: `apps/docs/scripts/publish/plan.mjs`, `items.mjs`, `verify-deployment.mjs`, `mirror.mjs`
- Test: `apps/docs/scripts/publish/plan.test.mjs`, `items.test.mjs`, `mirror.test.mjs`

**Interfaces:**
- Consumes: `realVersions` (Task 1); `lineKey`, `tagKey`, `DEV_KEY`, `MAINLINE_KEY`, `SUPPORT_KEY`, `deriveSupportMatrix`, `parseManifestItems`, `assembleVersionsDocument`, `readManifestItems` from `@coder/docs-manifest`; `put` from `@vercel/blob`.
- Produces:
  - `planPublish(ref, versions): PublishPlan` where `PublishPlan = { kind: "line" | "tag" | "dev"; id: string; label: string; ref: string; line?: string; root: boolean; mainline: string; support: Record<string, string>; aliasHost: string }` and `aliasHost` is `docs-line-2-36`, `docs-tag-2-36-4`, or `docs-main` (dots to hyphens).
  - CLI `plan.mjs <ref>` prints the plan as JSON; `plan.mjs --env <ref>` prints `KEY=value` lines for the build environment (`DOCS_VERSION_ID`, `DOCS_VERSION_LABEL`, `DOCS_VERSION_REF`, `DOCS_VERSION_CHANNEL`, `DOCS_VERSION_ROOT`).
  - `buildPublishItems({ plan, sha, deployment, publishedAt, release? }): Record<string, unknown>` returning the items file for `docs-manifest write` (the version item, `support`, and `mainline` when `plan.root`); `release` is `{ releasedAt, releaseUrl }` for tags.
  - CLI `items.mjs --plan plan.json --sha <sha> --deployment <url> [--release release.json] --out items.json`.
  - `verify-deployment.mjs --deployment <url> --plan plan.json` fetches, with `x-vercel-protection-bypass: $ARCHIVE_PROTECTION_BYPASS_SECRET`, the version's landing page (`<url><basePath><prefix>/`) and search index (`<url><assetPrefix>/api/search`), requiring 200, `text/html` containing `<html`, and a JSON index, and exits non-zero otherwise.
  - `mirrorVersions({ items, now }): { body: string; document }` (pure) and CLI `mirror.mjs` that reads the store through `readManifestItems`, assembles the document, and uploads it with `put("versions.json", body, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json; charset=utf-8", cacheControlMaxAge: 60 })` using `BLOB_READ_WRITE_TOKEN`.

- [ ] **Step 1: Write the failing tests**

`apps/docs/scripts/publish/plan.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { planPublish, publishEnv } from "./plan.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
  { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

test("a release branch is a line, the mainline line is root", () => {
  const plan = planPublish("release/2.36", versions);
  assert.deepEqual(plan, {
    kind: "line", id: "2.36", label: "v2.36", ref: "release/2.36", root: false, mainline: "2.37",
    support: { "2.37": "mainline", "2.36": "stable", "2.29": "esr" }, aliasHost: "docs-line-2-36", channel: "stable",
  });
  assert.equal(planPublish("release/2.37", versions).root, true);
  assert.equal(planPublish("release/2.38", versions).channel, undefined);
});

test("a tag is frozen and names its line; main is the dev section", () => {
  const tag = planPublish("v2.36.4", versions);
  assert.equal(tag.kind, "tag");
  assert.equal(tag.id, "2.36.4");
  assert.equal(tag.line, "2.36");
  assert.equal(tag.root, false);
  assert.equal(tag.aliasHost, "docs-tag-2-36-4");
  const dev = planPublish("main", versions);
  assert.deepEqual([dev.kind, dev.id, dev.aliasHost, dev.channel], ["dev", "main", "docs-main", "development"]);
});

test("anything else is rejected", () => {
  for (const ref of ["v2.36.4-rc.1", "release/2", "feature/x", "refs/heads/main", "2.36"]) {
    assert.throws(() => planPublish(ref, versions), /not a publishable ref/, ref);
  }
});

test("publishEnv renders the build environment", () => {
  const env = publishEnv(planPublish("release/2.37", versions));
  assert.deepEqual(env, { DOCS_VERSION_ID: "2.37", DOCS_VERSION_LABEL: "v2.37", DOCS_VERSION_REF: "release/2.37", DOCS_VERSION_CHANNEL: "mainline", DOCS_VERSION_ROOT: "1" });
  assert.equal(publishEnv(planPublish("v2.36.4", versions)).DOCS_VERSION_ROOT, undefined);
});
```

`apps/docs/scripts/publish/items.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifestItems } from "@coder/docs-manifest";
import { buildPublishItems } from "./items.mjs";
import { planPublish } from "./plan.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
];
const sha = "22f4284f8fa67bc3af6fc38e0079616d39128566";
const deployment = "https://coder-docs-versions-abc123-codercom.vercel.app";
const publishedAt = "2026-09-05T10:00:00Z";

test("a line writes its item and the support matrix", () => {
  const items = buildPublishItems({ plan: planPublish("release/2.36", versions), sha, deployment, publishedAt });
  assert.deepEqual(Object.keys(items).sort(), ["line_2-36", "support"]);
  assert.deepEqual(items["line_2-36"], { id: "2.36", label: "v2.36", ref: "release/2.36", sha, deployment, publishedAt });
  const manifest = parseManifestItems(items);
  assert.equal(manifest.lines.get("2.36")?.deployment, deployment);
});

test("the mainline line also writes mainline", () => {
  const items = buildPublishItems({ plan: planPublish("release/2.37", versions), sha, deployment, publishedAt });
  assert.equal(items.mainline, "2.37");
});

test("a tag carries release metadata when given, and main writes dev_main", () => {
  const items = buildPublishItems({
    plan: planPublish("v2.36.4", versions), sha, deployment, publishedAt,
    release: { releasedAt: "2026-08-28T17:02:11Z", releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4" },
  });
  assert.deepEqual(items["tag_2-36-4"], {
    id: "2.36.4", line: "2.36", ref: "v2.36.4", sha, deployment, publishedAt,
    releasedAt: "2026-08-28T17:02:11Z", releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
  });
  const dev = buildPublishItems({ plan: planPublish("main", versions), sha, deployment, publishedAt });
  assert.deepEqual(dev.dev_main, { id: "main", ref: "main", sha, deployment, publishedAt });
  parseManifestItems(dev);
});

test("a deployment that is not an https origin is rejected before the write", () => {
  assert.throws(() => buildPublishItems({ plan: planPublish("main", versions), sha, deployment: `${deployment}/x`, publishedAt }), /deployment/);
});
```

`apps/docs/scripts/publish/mirror.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { mirrorVersions } from "./mirror.mjs";

test("the mirror body is the assembled document without deployment URLs", () => {
  const { body, document } = mirrorVersions({
    items: {
      ["line_2-37"]: {
        id: "2.37",
        label: "v2.37",
        ref: "release/2.37",
        sha: "22f4284f8fa67bc3af6fc38e0079616d39128566",
        deployment: "https://coder-docs-versions-abc123-codercom.vercel.app",
        publishedAt: "2026-09-05T09:00:00Z",
      },
      mainline: "2.37",
    },
    now: new Date("2026-09-05T10:00:00Z"),
  });
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.mainline, "2.37");
  assert.equal(document.generatedAt, "2026-09-05T10:00:00.000Z");
  assert.equal(body, JSON.stringify(document));
  assert.equal(body.includes("vercel.app"), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --import tsx --test "scripts/publish/*.test.mjs"`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `plan.mjs`**

```js
#!/usr/bin/env node
// From a coder/coder ref to what the publisher must build and write.
import { deriveSupportMatrix } from "@coder/docs-manifest";
import { realVersions } from "../../lib/versions.ts";

const LINE = /^release\/(\d+\.\d+)$/;
const TAG = /^v(\d+\.\d+\.\d+)$/;

export function planPublish(ref, versions = realVersions) {
  const mainlineVersion = versions.find((version) => version.latest);
  if (!mainlineVersion) throw new Error("the version config has no latest version");
  const mainline = mainlineVersion.id;
  const support = deriveSupportMatrix(versions);
  const channelOf = (id) => versions.find((version) => version.id === id)?.channel;
  // Retention anchor host names: docs-line-2-36, docs-tag-2-36-4, docs-main.
  const alias = (kind, id) => (kind === "dev" ? "docs-main" : `docs-${kind}-${id.replaceAll(".", "-")}`);

  let plan;
  if (ref === "main") {
    plan = { kind: "dev", id: "main", label: "main", ref, root: false, channel: "development" };
  } else if (LINE.test(ref)) {
    const id = ref.match(LINE)[1];
    plan = { kind: "line", id, label: `v${id}`, ref, root: id === mainline, channel: channelOf(id) };
  } else if (TAG.test(ref)) {
    const id = ref.match(TAG)[1];
    plan = { kind: "tag", id, label: `v${id}`, ref, line: id.split(".").slice(0, 2).join("."), root: false, channel: undefined };
  } else {
    throw new Error(`not a publishable ref (main, release/X.Y, or vX.Y.Z): ${JSON.stringify(ref)}`);
  }
  if (plan.channel === undefined) delete plan.channel;
  return { ...plan, mainline, support, aliasHost: alias(plan.kind, plan.id) };
}

/** The DOCS_VERSION_* variables for the build of this plan. */
export function publishEnv(plan) {
  const env = { DOCS_VERSION_ID: plan.id, DOCS_VERSION_LABEL: plan.label, DOCS_VERSION_REF: plan.ref };
  if (plan.channel) env.DOCS_VERSION_CHANNEL = plan.channel;
  if (plan.root) env.DOCS_VERSION_ROOT = "1";
  return env;
}

if (process.argv[1]?.endsWith("plan.mjs")) {
  const args = process.argv.slice(2);
  const asEnv = args.includes("--env");
  const ref = args.find((arg) => !arg.startsWith("--"));
  if (!ref) {
    process.stderr.write("usage: plan.mjs [--env] <ref>\n");
    process.exitCode = 1;
  } else {
    const plan = planPublish(ref);
    process.stdout.write(
      asEnv
        ? `${Object.entries(publishEnv(plan)).map(([key, value]) => `${key}=${value}`).join("\n")}\n`
        : `${JSON.stringify(plan, null, 2)}\n`,
    );
  }
}
```

- [ ] **Step 4: Implement `items.mjs`**

```js
#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { DEV_KEY, MAINLINE_KEY, SUPPORT_KEY, lineKey, parseManifestItems, tagKey } from "@coder/docs-manifest";

export function buildPublishItems({ plan, sha, deployment, publishedAt, release }) {
  const base = { ref: plan.ref, sha, deployment, publishedAt };
  const items = {};
  if (plan.kind === "line") items[lineKey(plan.id)] = { id: plan.id, label: plan.label, ...base };
  else if (plan.kind === "tag") items[tagKey(plan.id)] = { id: plan.id, line: plan.line, ...base, ...(release ?? {}) };
  else items[DEV_KEY] = { id: "main", ...base };
  items[SUPPORT_KEY] = plan.support;
  if (plan.root) items[MAINLINE_KEY] = plan.id;
  parseManifestItems(items); // throws ManifestParseError naming the bad field (e.g. deployment)
  return items;
}

function flag(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

if (process.argv[1]?.endsWith("items.mjs")) {
  const args = process.argv.slice(2);
  const planFile = flag(args, "--plan");
  const sha = flag(args, "--sha");
  const deployment = flag(args, "--deployment");
  const releaseFile = flag(args, "--release");
  const out = flag(args, "--out");
  if (!planFile || !sha || !deployment || !out) {
    process.stderr.write("usage: items.mjs --plan plan.json --sha <sha> --deployment <url> [--release release.json] --out items.json\n");
    process.exit(1);
  }
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const release = releaseFile ? JSON.parse(await readFile(releaseFile, "utf8")) : undefined;
  const items = buildPublishItems({ plan, sha, deployment, publishedAt: new Date().toISOString(), release });
  await writeFile(out, `${JSON.stringify(items, null, 2)}\n`);
  process.stdout.write(`${Object.keys(items).join(", ")}\n`);
}
```

- [ ] **Step 5: Implement `verify-deployment.mjs` and `mirror.mjs`**

`verify-deployment.mjs`:

```js
#!/usr/bin/env node
// Prove the deployment serves this version before the manifest points at it.
import { readFile } from "node:fs/promises";
import { normalizeBasePath, versionAssetPrefix } from "../single-version.mjs";

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }
const args = process.argv.slice(2);
const deployment = flag(args, "--deployment");
const planFile = flag(args, "--plan");
if (!deployment || !planFile) { process.stderr.write("usage: verify-deployment.mjs --deployment <url> --plan plan.json\n"); process.exit(1); }
const plan = JSON.parse(await readFile(planFile, "utf8"));
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const version = { id: plan.id, label: plan.label, ref: plan.ref, latest: plan.root };
const assetPrefix = versionAssetPrefix(version, basePath) ?? "";
const pagePrefix = plan.root ? basePath : `${basePath}/@${plan.id}`;
const headers = process.env.ARCHIVE_PROTECTION_BYPASS_SECRET
  ? { "x-vercel-protection-bypass": process.env.ARCHIVE_PROTECTION_BYPASS_SECRET }
  : {};

let failures = 0;
async function expect(label, url, check) {
  const response = await fetch(url, { headers, redirect: "manual" });
  const problem = await check(response);
  console.log(`${problem ? "FAIL" : "ok  "} ${label} ${response.status}${problem ? ` (${problem})` : ""}`);
  if (problem) failures++;
}

await expect("landing page", `${deployment}${pagePrefix}/`, async (r) => {
  if (r.status !== 200) return `status ${r.status}`;
  if (!(r.headers.get("content-type") ?? "").includes("text/html")) return "not html";
  const text = await r.text();
  if (!text.includes("<html")) return "no html document";
  if (text.includes("x-middleware")) return "middleware header leaked into body";
  return null;
});
await expect("search index", `${deployment}${assetPrefix}/api/search`, async (r) => {
  if (r.status !== 200) return `status ${r.status}`;
  try { JSON.parse(await r.text()); } catch { return "index is not JSON"; }
  return null;
});
if (failures > 0) { console.error(`${failures} check(s) failed; the manifest must not point at this deployment`); process.exit(1); }
```

`mirror.mjs`:

```js
#!/usr/bin/env node
// Public, unprotected copy of /versions.json for consumers outside the docs
// host. Assembled from the store with the router's own function; only
// generatedAt differs from what the router serves.
import { put } from "@vercel/blob";
import { assembleVersionsDocument, parseManifestItems, readManifestItems } from "@coder/docs-manifest";

export function mirrorVersions({ items, now }) {
  const document = assembleVersionsDocument(parseManifestItems(items), now);
  return { body: JSON.stringify(document), document };
}

if (process.argv[1]?.endsWith("mirror.mjs")) {
  const need = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} must be set`); return v; };
  const items = await readManifestItems({
    token: need("DOCS_VERSIONS_WRITE_TOKEN"),
    teamId: need("VERCEL_TEAM_ID"),
    configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  });
  const { body, document } = mirrorVersions({ items, now: new Date() });
  const result = await put("versions.json", body, {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json; charset=utf-8",
    cacheControlMaxAge: 60,
    token: need("BLOB_READ_WRITE_TOKEN"),
  });
  console.log(`mirrored ${document.lines.length} lines and ${document.tags.length} tags to ${result.url}`);
}
```

Add the four package scripts: `"publish:plan": "node --import tsx scripts/publish/plan.mjs"`, `"publish:items": "node --import tsx scripts/publish/items.mjs"`, `"publish:verify": "node scripts/publish/verify-deployment.mjs"`, `"publish:mirror": "node --import tsx scripts/publish/mirror.mjs"`.
`plan.mjs` imports `lib/versions.ts`, hence `--import tsx`; the app test script already uses `node --test` on `.mjs` files, so add `"test:publish": "node --import tsx --test \"scripts/publish/*.test.mjs\""` and chain it into `test`.

- [ ] **Step 6: Run the tests, lint, typecheck**

Run: `pnpm install && pnpm --filter @coder/docs-manifest build && cd apps/docs && pnpm run test:publish && pnpm run lint && pnpm run typecheck && pnpm run publish:plan -- release/2.36 && pnpm run publish:plan -- --env v2.36.4`
Expected: 10 tests pass; the two CLI runs print the plan JSON and the env lines.

- [ ] **Step 7: Commit**

```bash
git add pnpm-workspace.yaml pnpm-lock.yaml apps/docs/package.json apps/docs/scripts/publish
git commit -m "feat(docs-site): publisher helpers for planning, manifest items, verification, and the mirror

Assisted-by: AI"
```

---

### Task 5: The publisher workflow

**Files:**
- Create: `.github/workflows/publish-version.yml`

**Interfaces:**
- Consumes: Tasks 1–4 scripts; the `docs-publish` GitHub Environment (Task 7 runbook) with secrets `VERCEL_TOKEN` (archive project deploy token), `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (archive), `DOCS_VERSIONS_WRITE_TOKEN` (team-scoped REST token for Global Config), `BLOB_READ_WRITE_TOKEN`, `ARCHIVE_PROTECTION_BYPASS_SECRET`, `DOCS_ENGINE_READ_TOKEN` (optional, for callers in other repositories); repository variables `DOCS_VERSIONS_GLOBAL_CONFIG_ID`, `VERCEL_TEAM_ID`, `DOCS_BASE_PATH`, `DOCS_ALIAS_DOMAIN`.
- Produces: a reusable workflow with inputs `ref` (required), `content_repository` (default `coder/coder`), `runner` (default `depot-ubuntu-22.04-4`), `force` (boolean, republish a tag), and outputs `deployment`, `sha`, `skipped`.

- [ ] **Step 1: Write the workflow**

`.github/workflows/publish-version.yml`:

```yaml
# Publish one coder/coder ref (main, release/X.Y, or vX.Y.Z) as one immutable
# deployment in the archive project and point the manifest at it.
#
# Order matters: resolve → (tag already published? stop) → build → deploy →
# verify → alias (retention anchor) → one manifest write → mirror. Nothing a
# reader can reach changes until the manifest write, and that write never
# happens for a deployment that failed verification or has no alias.
name: publish-version

on:
  workflow_call:
    inputs:
      ref:
        description: main, release/X.Y, or vX.Y.Z
        type: string
        required: true
      content_repository:
        description: The repository holding docs/, as owner/name
        type: string
        default: coder/coder
      runner:
        description: runs-on label; needs 16 GB of memory
        type: string
        default: depot-ubuntu-22.04-4
      force:
        description: Republish a tag that already has a manifest entry
        type: boolean
        default: false
    outputs:
      deployment:
        value: ${{ jobs.publish.outputs.deployment }}
      sha:
        value: ${{ jobs.publish.outputs.sha }}
      skipped:
        value: ${{ jobs.publish.outputs.skipped }}
  workflow_dispatch:
    inputs:
      ref:
        description: main, release/X.Y, or vX.Y.Z
        type: string
        required: true
      content_repository:
        description: The repository holding docs/, as owner/name
        type: string
        default: coder/coder
      runner:
        description: runs-on label; needs 16 GB of memory
        type: string
        default: depot-ubuntu-22.04-4
      force:
        description: Republish a tag that already has a manifest entry
        type: boolean
        default: false

permissions:
  contents: read

concurrency:
  group: publish-${{ inputs.ref }}
  cancel-in-progress: true

jobs:
  publish:
    name: publish ${{ inputs.ref }}
    runs-on: ${{ inputs.runner }}
    timeout-minutes: 30
    environment: docs-publish
    outputs:
      deployment: ${{ steps.deploy.outputs.url }}
      sha: ${{ steps.resolve.outputs.sha }}
      skipped: ${{ steps.existing.outputs.skipped }}
    env:
      VERCEL_CLI_VERSION: 59.3.0
      DOCS_BASE_PATH: ${{ vars.DOCS_BASE_PATH }}
    steps:
      - name: Validate inputs
        shell: bash
        env:
          REF: ${{ inputs.ref }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
        run: |
          set -euo pipefail
          [[ "$REF" == main || "$REF" =~ ^release/[0-9]+\.[0-9]+$ || "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] \
            || { echo "ref must be main, release/X.Y, or vX.Y.Z" >&2; exit 1; }
          [[ "$CONTENT_REPOSITORY" =~ ^[A-Za-z0-9](-?[A-Za-z0-9])*/[A-Za-z0-9._-]+$ ]] || { echo "content_repository must be owner/name" >&2; exit 1; }

      - name: Resolve the ref to a commit
        id: resolve
        shell: bash
        env:
          REF: ${{ inputs.ref }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
        run: |
          set -euo pipefail
          if [[ "$REF" == v* ]]; then full="refs/tags/$REF"; else full="refs/heads/$REF"; fi
          # Tags may be annotated: ^{} dereferences to the commit.
          line=$(git ls-remote "https://github.com/$CONTENT_REPOSITORY.git" "$full" "$full^{}" | tail -n 1)
          sha=${line%%[[:space:]]*}
          [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "could not resolve $REF in $CONTENT_REPOSITORY" >&2; exit 1; }
          echo "sha=$sha" >> "$GITHUB_OUTPUT"
          echo "$REF is $sha"

      - name: Check out docs-engine at the pinned workflow commit
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          repository: coder/docs-engine
          ref: ${{ github.workflow_sha }}
          path: engine
          token: ${{ secrets.DOCS_ENGINE_READ_TOKEN || github.token }}
          persist-credentials: false

      - name: Install pnpm
        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
        with:
          package_json_file: engine/package.json

      - name: Set up Node
        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: 22

      - name: Install dependencies
        working-directory: engine
        run: pnpm install --frozen-lockfile

      - name: Build the workspace packages
        working-directory: engine
        run: pnpm turbo run build --filter=@coder/docs-manifest --filter=@coder/docs-transforms --filter=@coder/docs-build --filter=@coder/docs-sources --filter=@coder/docs-ui --filter=@coder/docs-next --filter=@coder/docs-theme --filter=@coder/docs-config

      - name: Plan the publish
        id: plan
        working-directory: engine/apps/docs
        env:
          REF: ${{ inputs.ref }}
        run: |
          set -euo pipefail
          pnpm run --silent publish:plan -- "$REF" > "$RUNNER_TEMP/plan.json"
          pnpm run --silent publish:plan -- --env "$REF" >> "$GITHUB_ENV"
          cat "$RUNNER_TEMP/plan.json"
          echo "kind=$(node -p "JSON.parse(require('fs').readFileSync('$RUNNER_TEMP/plan.json','utf8')).kind")" >> "$GITHUB_OUTPUT"
          echo "alias_host=$(node -p "JSON.parse(require('fs').readFileSync('$RUNNER_TEMP/plan.json','utf8')).aliasHost")" >> "$GITHUB_OUTPUT"
          echo "id=$(node -p "JSON.parse(require('fs').readFileSync('$RUNNER_TEMP/plan.json','utf8')).id")" >> "$GITHUB_OUTPUT"

      - name: Stop if this tag is already published
        id: existing
        if: steps.plan.outputs.kind == 'tag' && !inputs.force
        working-directory: engine
        env:
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
          TAG_ID: ${{ steps.plan.outputs.id }}
        run: |
          set -euo pipefail
          key="tag_${TAG_ID//./-}"
          if pnpm --filter @coder/docs-manifest --silent manifest show | node -e '
            let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); process.exit(j.items.some(i=>i.key===process.argv[1])?0:1)})' "$key"; then
            echo "tag $TAG_ID is already published; a tag is published once (use force to republish)"
            echo "skipped=true" >> "$GITHUB_OUTPUT"
          else
            echo "skipped=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Check out the content tree at the resolved commit
        if: steps.existing.outputs.skipped != 'true'
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          repository: ${{ inputs.content_repository }}
          ref: ${{ steps.resolve.outputs.sha }}
          path: content
          sparse-checkout: docs
          sparse-checkout-cone-mode: true
          persist-credentials: false

      - name: Build the version
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine
        env:
          DOCS_ROOT: ${{ github.workspace }}/content/docs
          DOCS_SOURCE_REPO: https://github.com/${{ inputs.content_repository }}
        run: |
          set -euo pipefail
          pnpm turbo run build --filter=@coder/docs-site
          pnpm --filter @coder/docs-site build:output

      - name: Deploy the prebuilt output to the archive project
        if: steps.existing.outputs.skipped != 'true'
        id: deploy
        working-directory: engine/apps/docs
        env:
          VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}
          VERCEL_ORG_ID: ${{ secrets.VERCEL_ORG_ID }}
          VERCEL_PROJECT_ID: ${{ secrets.VERCEL_PROJECT_ID }}
          REF: ${{ inputs.ref }}
          SHA: ${{ steps.resolve.outputs.sha }}
        run: |
          set -euo pipefail
          npx --yes "vercel@${VERCEL_CLI_VERSION}" pull --yes --environment=preview --token="$VERCEL_TOKEN"
          url=$(npx --yes "vercel@${VERCEL_CLI_VERSION}" deploy --prebuilt --archive=tgz --yes \
            --meta ref="$REF" --meta sha="$SHA" --token="$VERCEL_TOKEN")
          echo "url=$url" >> "$GITHUB_OUTPUT"
          echo "Deployed: $url"

      - name: Verify the deployment serves this version
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine/apps/docs
        env:
          ARCHIVE_PROTECTION_BYPASS_SECRET: ${{ secrets.ARCHIVE_PROTECTION_BYPASS_SECRET }}
          URL: ${{ steps.deploy.outputs.url }}
        run: pnpm run --silent publish:verify -- --deployment "$URL" --plan "$RUNNER_TEMP/plan.json"

      - name: Anchor the deployment with its alias
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine/apps/docs
        env:
          VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}
          URL: ${{ steps.deploy.outputs.url }}
          ALIAS: ${{ steps.plan.outputs.alias_host }}.${{ vars.DOCS_ALIAS_DOMAIN }}
        run: |
          set -euo pipefail
          # An aliased deployment is exempt from Vercel's retention policy; the
          # manifest still records the immutable deployment URL.
          npx --yes "vercel@${VERCEL_CLI_VERSION}" alias set "$URL" "$ALIAS" --token="$VERCEL_TOKEN"
          npx --yes "vercel@${VERCEL_CLI_VERSION}" alias ls --limit 100 --token="$VERCEL_TOKEN" | grep -F "$ALIAS" >/dev/null \
            || { echo "alias $ALIAS not listed after set" >&2; exit 1; }

      - name: Look up the GitHub release for a tag
        if: steps.existing.outputs.skipped != 'true' && steps.plan.outputs.kind == 'tag'
        env:
          GH_TOKEN: ${{ github.token }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
          REF: ${{ inputs.ref }}
        run: |
          set -euo pipefail
          if gh api "repos/$CONTENT_REPOSITORY/releases/tags/$REF" \
               --jq '{releasedAt: .published_at, releaseUrl: .html_url}' > "$RUNNER_TEMP/release.json" 2>/dev/null; then
            echo "release metadata recorded"
          else
            rm -f "$RUNNER_TEMP/release.json"; echo "no GitHub release for $REF; publishing without release metadata"
          fi

      - name: Write the manifest (one request)
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine
        env:
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
          URL: ${{ steps.deploy.outputs.url }}
          SHA: ${{ steps.resolve.outputs.sha }}
        run: |
          set -euo pipefail
          release=(); [[ -f "$RUNNER_TEMP/release.json" ]] && release=(--release "$RUNNER_TEMP/release.json")
          pnpm --filter @coder/docs-site --silent publish:items -- --plan "$RUNNER_TEMP/plan.json" --sha "$SHA" --deployment "$URL" "${release[@]}" --out "$RUNNER_TEMP/items.json"
          pnpm --filter @coder/docs-manifest --silent manifest write --file "$RUNNER_TEMP/items.json"

      - name: Refresh the public mirror of /versions.json
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine/apps/docs
        env:
          DOCS_VERSIONS_WRITE_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
          BLOB_READ_WRITE_TOKEN: ${{ secrets.BLOB_READ_WRITE_TOKEN }}
        run: pnpm run --silent publish:mirror

      - name: Republish the previous mainline line under its prefix
        if: steps.existing.outputs.skipped != 'true' && steps.plan.outputs.kind == 'line' && env.DOCS_VERSION_ROOT == '1'
        env:
          GH_TOKEN: ${{ github.token }}
          NEW_MAINLINE: ${{ steps.plan.outputs.id }}
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
        working-directory: engine
        run: |
          set -euo pipefail
          # The store's mainline was just overwritten with this line, so the
          # previous root line is found by its deployment: the one line whose
          # pages were built at the root. It is the line that is not this one
          # and whose item predates this run; simplest robust rule: republish
          # every other line that is in the support matrix as mainline's
          # predecessor is always still supported. Dispatch, do not wait.
          previous=$(pnpm --filter @coder/docs-manifest --silent manifest show | node -e '
            let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);
            const lines=j.items.filter(i=>i.key.startsWith("line_")).map(i=>i.value.id).filter(id=>id!==process.argv[1]);
            const supported=Object.keys(j.versions.lines.filter(l=>l.support==="supported").reduce((a,l)=>(a[l.id]=1,a),{}));
            const cands=lines.filter(id=>supported.includes(id)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
            process.stdout.write(cands[0]??"")})' "$NEW_MAINLINE")
          if [[ -n "$previous" ]]; then
            echo "mainline moved to $NEW_MAINLINE; republishing release/$previous under its prefix"
            gh workflow run publish-version.yml -R "$GITHUB_REPOSITORY" -f ref="release/$previous"
          fi
```

The last step needs `permissions: actions: write` on the job; add it to the job's `permissions` block (`contents: read`, `actions: write`).
Keep the inline Node one-liners readable; if they grow, move them into `apps/docs/scripts/publish/previous-mainline.mjs` with a unit test (the rule: the highest supported line other than the new mainline).

- [ ] **Step 2: Validate the workflow file**

Run: `npx --yes @action-validator/cli .github/workflows/publish-version.yml` if available; otherwise `node -e "require('js-yaml')"` is not present, so use `pnpm exec biome check .github/workflows/publish-version.yml` for syntax and read it through once against the step order in the file header.
Then dispatch a dry run by hand once the runbook (Task 7) has created the environment: `gh workflow run publish-version.yml -f ref=release/2.36` and follow the job.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/publish-version.yml
git commit -m "ci: publisher workflow that builds one version, deploys, verifies, aliases, then writes the manifest

Assisted-by: AI"
```

---

### Task 6: Republish matrix, backfill, and the coder/coder trigger

**Files:**
- Create: `.github/workflows/republish-lines.yml`, `.github/workflows/backfill-versions.yml`, `docs/superpowers/upstream/coder-coder-docs-publish.yml`

**Interfaces:**
- Consumes: `publish-version.yml` via `workflow_call` (`uses: ./.github/workflows/publish-version.yml` with `secrets: inherit`).
- Produces: two operator workflows and the trigger file to be opened as a pull request in coder/coder.

- [ ] **Step 1: The republish matrix**

`.github/workflows/republish-lines.yml`:

```yaml
# After a docs-engine change (theme, components, engine packages): rebuild
# every release line and main from the store. Frozen tags are excluded unless
# `tags` is set, which is the emergency path for a defect in shared client code.
name: republish-lines

on:
  workflow_dispatch:
    inputs:
      tags:
        description: Also republish every frozen tag (emergency only)
        type: boolean
        default: false
      max_parallel:
        description: Concurrent builds
        type: number
        default: 3

permissions:
  contents: read

jobs:
  enumerate:
    runs-on: ubuntu-latest
    environment: docs-publish
    outputs:
      refs: ${{ steps.list.outputs.refs }}
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with: { persist-credentials: false }
      - uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with: { node-version: 22 }
      - run: pnpm install --frozen-lockfile && pnpm --filter @coder/docs-manifest build
      - id: list
        env:
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
          WITH_TAGS: ${{ inputs.tags }}
        run: |
          set -euo pipefail
          refs=$(pnpm --filter @coder/docs-manifest --silent manifest show | node -e '
            let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);
            const out=[]; for (const i of j.items) {
              if (i.key.startsWith("line_")) out.push(`release/${i.value.id}`);
              else if (i.key==="dev_main") out.push("main");
              else if (process.env.WITH_TAGS==="true" && i.key.startsWith("tag_")) out.push(`v${i.value.id}`);
            } process.stdout.write(JSON.stringify(out))})')
          echo "refs=$refs" >> "$GITHUB_OUTPUT"
          echo "$refs"

  publish:
    needs: enumerate
    strategy:
      fail-fast: false
      max-parallel: ${{ fromJSON(inputs.max_parallel) }}
      matrix:
        ref: ${{ fromJSON(needs.enumerate.outputs.refs) }}
    uses: ./.github/workflows/publish-version.yml
    with:
      ref: ${{ matrix.ref }}
      force: ${{ inputs.tags }}
    secrets: inherit
```

- [ ] **Step 2: The backfill**

`.github/workflows/backfill-versions.yml`:

```yaml
# First population of the archive: main, then every release line from 2.9,
# then every release tag from v2.9.0, oldest last so the current lines are
# live first. Publishing is idempotent for tags, so a rerun only fills gaps.
name: backfill-versions

on:
  workflow_dispatch:
    inputs:
      lines:
        description: Publish release lines (and main)
        type: boolean
        default: true
      tags:
        description: Publish release tags
        type: boolean
        default: false
      floor:
        description: Oldest line to include, as X.Y
        type: string
        default: "2.9"
      max_parallel:
        description: Concurrent builds
        type: number
        default: 10
      content_repository:
        type: string
        default: coder/coder

permissions:
  contents: read

jobs:
  enumerate:
    runs-on: ubuntu-latest
    outputs:
      refs: ${{ steps.list.outputs.refs }}
    steps:
      - id: list
        env:
          REPO: ${{ inputs.content_repository }}
          LINES: ${{ inputs.lines }}
          TAGS: ${{ inputs.tags }}
          FLOOR: ${{ inputs.floor }}
        run: |
          set -euo pipefail
          [[ "$FLOOR" =~ ^[0-9]+\.[0-9]+$ ]] || { echo "floor must be X.Y" >&2; exit 1; }
          git ls-remote --heads --tags "https://github.com/$REPO.git" > refs.txt
          node -e '
            const fs=require("fs"); const floor=process.env.FLOOR.split(".").map(Number);
            const ge=(a)=>a[0]>floor[0]||(a[0]===floor[0]&&a[1]>=floor[1]);
            const lines=[], tags=[];
            for (const l of fs.readFileSync("refs.txt","utf8").split("\n")) {
              const m=l.match(/\trefs\/heads\/release\/(\d+)\.(\d+)$/); if (m && ge([+m[1],+m[2]])) lines.push(`release/${m[1]}.${m[2]}`);
              const t=l.match(/\trefs\/tags\/v(\d+)\.(\d+)\.(\d+)$/); if (t && ge([+t[1],+t[2]])) tags.push(`v${t[1]}.${t[2]}.${t[3]}`);
            }
            const desc=(a,b)=>b.localeCompare(a,undefined,{numeric:true});
            const out=[]; if (process.env.LINES==="true") out.push("main", ...lines.sort(desc));
            if (process.env.TAGS==="true") out.push(...[...new Set(tags)].sort(desc));
            fs.appendFileSync(process.env.GITHUB_OUTPUT, `refs=${JSON.stringify(out)}\n`); console.log(out.length, "refs");'

  publish:
    needs: enumerate
    strategy:
      fail-fast: false
      max-parallel: ${{ fromJSON(inputs.max_parallel) }}
      matrix:
        ref: ${{ fromJSON(needs.enumerate.outputs.refs) }}
    uses: ./.github/workflows/publish-version.yml
    with:
      ref: ${{ matrix.ref }}
      content_repository: ${{ inputs.content_repository }}
    secrets: inherit
```

GitHub caps a matrix at 256 jobs; 371 tags exceed it.
Add an input `tag_chunk` (`0` or `1`, default `0`) and have the enumerator emit only the tags whose index modulo 2 equals it, so the backfill runs the tags in two dispatches; document this in the runbook.

- [ ] **Step 3: The coder/coder trigger**

`docs/superpowers/upstream/coder-coder-docs-publish.yml` (to be opened as a pull request in coder/coder as `.github/workflows/docs-publish.yml`):

```yaml
# Publish the docs of this ref with coder/docs-engine whenever a qualifying
# push lands: main and release/X.Y when docs/ changed (outside docs/.style/),
# and every vX.Y.Z tag. The token can only start the publish workflow.
name: docs-publish

on:
  push:
    branches: [main, "release/**"]
    paths: ["docs/**", "!docs/.style/**"]
    tags: ["v[0-9]+.[0-9]+.[0-9]+"]

permissions: {}

jobs:
  dispatch:
    if: github.ref_type == 'tag' || startsWith(github.ref, 'refs/heads/')
    runs-on: ubuntu-latest
    steps:
      - name: Start the publisher in coder/docs-engine
        env:
          GH_TOKEN: ${{ secrets.DOCS_ENGINE_PUBLISH_TOKEN }}
          REF: ${{ github.ref_name }}
        run: |
          set -euo pipefail
          [[ "$REF" == main || "$REF" =~ ^release/[0-9]+\.[0-9]+$ || "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a publishable ref: $REF"; exit 0; }
          gh workflow run publish-version.yml -R coder/docs-engine -f ref="$REF" -f content_repository="$GITHUB_REPOSITORY"
```

A `push` event fires for either branches or tags; `paths` applies only to branch pushes, so a tag push runs regardless of which files changed, which is the intended rule.
`DOCS_ENGINE_PUBLISH_TOKEN` is a fine-grained token on coder/docs-engine with Actions: write only.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/republish-lines.yml .github/workflows/backfill-versions.yml docs/superpowers/upstream/coder-coder-docs-publish.yml
git commit -m "ci: republish matrix, backfill, and the coder/coder trigger for the publisher

Assisted-by: AI"
```

---

### Task 7: Runbook, architecture notes, and spec corrections

**Files:**
- Modify: `apps/docs/README.md`, `ARCHITECTURE.md`, `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`

- [ ] **Step 1: Runbook in `apps/docs/README.md`**

Add a section "Single-version builds and the publisher" with:

- The environment contract table from Task 1 and a local example: `DOCS_VERSION_ID=2.36 DOCS_VERSION_REF=release/2.36 DOCS_VERSION_CHANNEL=stable DOCS_BASE_PATH=/beta-docs DOCS_ROOT=/path/to/coder/docs pnpm build && pnpm build:output`.
- The publisher's order of operations (resolve, tag check, build, deploy, verify, alias, one manifest write, mirror) and why the manifest write is last.
- **Archive project stand-up** (dashboard): create `coder-docs-versions` with no Git integration, framework Other (`null`); Deployment Protection (Vercel Authentication) for all deployments; Settings, Security, Deployment Retention Policy: set every class to the 3-year maximum, and note that Vercel removed Unlimited on 15 October 2025, so the alias anchor is the primary protection; create a Protection Bypass for Automation secret and put it on `coder-docs-router` as `ARCHIVE_PROTECTION_BYPASS_SECRET` (replacing the `coder-docs` secret); create a deploy token scoped to this project.
- **Blob store**: create `docs-versions-mirror` (public), copy `BLOB_READ_WRITE_TOKEN`.
- **GitHub environment `docs-publish`** on coder/docs-engine with required reviewers off (publishes are trusted content from protected refs) but restricted to the `main` branch, holding the secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `DOCS_VERSIONS_WRITE_TOKEN`, `BLOB_READ_WRITE_TOKEN`, `ARCHIVE_PROTECTION_BYPASS_SECRET`; repository variables `VERCEL_TEAM_ID`, `DOCS_VERSIONS_GLOBAL_CONFIG_ID`, `DOCS_BASE_PATH=/beta-docs`, `DOCS_ALIAS_DOMAIN`.
- **First publish**: `gh workflow run publish-version.yml -f ref=main`, watch the job, then `curl` the router for `/beta-docs/@main/` through its bypass secret; then `release/2.37` (root), then the supported lines, then `backfill-versions` with `lines: true`, then `tags: true` in two chunks.
- **Cutover checklist** (not executed by this plan): point the coder.com reverse proxy at `coder-docs-router`'s domain for `/beta-docs`; rollback is pointing it back.

One sentence per line.

- [ ] **Step 2: ARCHITECTURE.md**

In "Public docs site", after the S1 paragraph, add:

```markdown
`apps/docs` also builds in single-version mode: `DOCS_VERSION_ID` selects one version, `DOCS_ROOT` supplies its docs tree, and `next.config.mjs` derives `basePath` from `DOCS_BASE_PATH` and `assetPrefix` from the version, so the export's assets and search index live under `/@<id>/` for every version but the mainline.
The publisher workflow (`publish-version.yml`) builds one ref per run, deploys it prebuilt to the archive project, verifies it through the protection bypass, anchors it with an alias so Vercel's retention policy never deletes it, and only then writes the manifest in one request and refreshes the public mirror of `/versions.json`.
```

- [ ] **Step 3: Spec corrections**

In `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`:

- Section 3, "Archive project": replace the sentence beginning "What keeps them alive is the policy" with: "Vercel removed the Unlimited retention option on 15 October 2025 (the maximum is now 3 years), so what keeps a version deployment alive is its alias: the publisher assigns each deployment a stable alias (`docs-line-2-36`, `docs-tag-2-36-4`, `docs-main`) before the manifest points at it, because Vercel never deletes an aliased deployment; the project's policy is set to the 3-year maximum as a second layer." Keep the sentence that follows about deployments being immutable, and change "never aliased to a domain" to "aliased only as a retention anchor, never to the public domain".
- Section 3, "Publisher workflow" list: insert after step 4 "Verify the deployment serves the version (landing page and search index) through the protection bypass, then assign its alias and confirm the alias resolves; stop if either fails." and renumber.
- Section 3, "Build mode": add "The publisher checks out `docs/` sparsely at the resolved SHA and hands the tree to the build through `DOCS_ROOT`; the git provider is not used." and "Under a base path the export is laid out under it, with the version's `_next/` and `api/search` under its asset prefix."
- Section 1, mirror paragraph: replace "with identical bytes" with "assembled from the store with the same function the router uses, so the bytes match the router's document except `generatedAt`".
- "Decisions taken": add "Version deployments are anchored by aliases because Unlimited retention no longer exists (2026-09-04)."

- [ ] **Step 4: Verify and commit**

Run: `pnpm lint && git grep -n -E "DOCS-[0-9]+" -- apps/docs/README.md ARCHITECTURE.md .github/workflows/publish-version.yml .github/workflows/republish-lines.yml .github/workflows/backfill-versions.yml docs/superpowers/upstream apps/docs/scripts/publish apps/docs/scripts/single-version.mjs apps/docs/scripts/build-output.mjs docs/superpowers/plans/2026-09-04-per-version-s2-publisher.md`
Expected: lint clean; the grep prints nothing.

```bash
git add apps/docs/README.md ARCHITECTURE.md docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md
git commit -m "docs: publisher runbook, archive stand-up with alias anchors, and spec corrections

Assisted-by: AI"
```

---

## Self-review

**Spec coverage.**
Section 3 build mode: single version from a tree, root variant at the root, one `next build`, own search index, `assetPrefix` (Tasks 1–3).
Archive project and retention (Task 7 runbook; correction 1).
Publisher steps 1–6: resolve SHA, tag idempotence, build, deploy prebuilt, one PATCH with `support` and `mainline`, previous-mainline republish (Task 5).
Concurrency one publish per ref, newest wins (Task 5 `concurrency`).
Triggers with the `docs/.style/` exclusion and the `vX.Y.Z` pattern (Task 6 upstream file).
Latency budget: the publisher does only one version's work; no step blocks on another version.
Republish matrix and backfill (Task 6).
Mirror to Blob with release metadata for tags (Tasks 4 and 5).
Not covered by design: the picker (S3) and the cutover itself (a proxy change on coder.com).

**Placeholder scan.** Every code step carries its code.
Three places tell the implementer to adapt to the existing code after reading it (the `DocsShell` prop name, the offlinedocs `staticOverrides` merge, and the `githubBlobSourceLink` return shape); each names the file to read and the behaviour that must hold.

**Type consistency.** `singleVersionFromEnv`, `normalizeBasePath`, `versionAssetPrefix` are used with the same signatures in Tasks 1–4; `PublishPlan` fields (`kind`, `id`, `label`, `ref`, `line`, `root`, `mainline`, `support`, `aliasHost`, `channel`) match between `plan.mjs`, `items.mjs`, `verify-deployment.mjs`, and the workflow's `jq`-style extraction; the store keys come only from `@coder/docs-manifest`.
