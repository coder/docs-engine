# Per-version publishing S2: single-version build, Blob archive, publisher, reconciler — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish one coder/coder ref (a release line, a tag, or `main`) into the private Blob archive under an immutable prefix and point the manifest at it, within minutes of the push, without touching any other version; keep the archive in step with GitHub with a scheduled reconciler.

**Architecture:** `apps/docs` gains a single-version mode selected by environment variables: one version, synced from a sparse checkout on disk, built with Next's `basePath` (`/beta-docs`) and a per-version `assetPrefix`, then laid out as the exact URL tree the router serves, with the version's assets and search index under its own prefix.
The manifest package learns that a `deployment` may carry a path prefix and that every item records the engine commit; the router learns to serve a private Blob store: it maps directory paths to `index.html`, redirects a missing trailing slash, reads objects through the store connected to its project, streams them, and sets the security headers.
A GitHub Actions publisher (Depot 16 GB runner) resolves the ref, builds it, uploads it to `versions/<id>/<sha>/`, verifies the upload by reading it back, writes the manifest in one request, refreshes the public mirror, and prunes unreferenced prefixes.
Matrix workflows republish every line and backfill the corpus, a trigger file for coder/coder dispatches the publisher, and an hourly reconciler detects and repairs drift.

**Tech Stack:** Node 22 ESM scripts with `node:test`, Next.js 16.3.4 static export, `@coder/docs-manifest` (S1), `@vercel/blob` 2.8.0 (`put`, `get`, `list`, `del`), GitHub Actions (`workflow_call`, `workflow_dispatch`, `schedule`, `concurrency`), Depot runners.

**Spec:** `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` as amended for the Blob archive (section 1 `deployment` and `engine`, section 2 router duties, section 3 in full, "Decisions taken").
S1 (`docs/superpowers/plans/2026-09-03-per-version-s1-manifest-router.md`, merged) supplies the manifest package and the router this plan extends.

## Decisions this plan applies

1. **Archive in a private Vercel Blob store, every version.** Vercel removed Unlimited retention on 15 October 2025; a Blob store has no retention policy, so an object stays until something deletes it.
   Each publish writes an immutable prefix `versions/<id>/<sha>/` and the manifest flip is the atomic publish; tags are written once; lines and `main` gain a new prefix per publish; prefixes the manifest no longer references are deleted after seven days.
2. **The router serves the archive.** A private store is delivered through Functions with the SDK's `get()`, so the router maps paths to objects, streams them, and sets the headers a Vercel static deployment used to set from `vercel.json`.
   The router reads through the store connected to its project (OIDC); it holds no long-lived Blob token.
3. **`deployment` may carry a path prefix; items record `engine`.** Both are additive changes to the S1 schema.
4. **Sparse checkout through `DOCS_ROOT`.** The publisher checks out `docs/` at the resolved commit the way the preview workflow does; the git provider is not extended.
5. **Base path and asset layout.** Under `basePath: "/beta-docs"` Next exports as if at the root; the layout places pages under `beta-docs/` and the version's `_next/` and `api/search` under `beta-docs/@<id>/` (the mainline keeps them under `beta-docs/`), matching `assetPrefix` and the router's rules.
6. **Images stay shared** through the mainline version, as on the stitched site today; every version still ships its own `public/` files.
7. **Verification before the manifest write.** The publisher reads the landing page and the search index back from the store and compares them to the upload index; a failed read-back stops the run before anything a reader can reach changes.
8. **A moved tag is never rebuilt automatically.** The reconciler dispatches publishes for behind lines and missing refs only; a tag whose commit changed is raised for a human.

## Global Constraints

- Node 22, pnpm 10 workspace, Biome; scripts are ESM `.mjs` tested with `node --test`; packages are TypeScript tested via `tsx`; no ticket IDs in committed files; commit trailer `Assisted-by: AI`; Markdown one sentence per line.
- Versions from the catalog: `next` 16.3.4, `react` 19.2.7, `zod` 4.4.3, `@vercel/global-config` 1.5.1; add `"@vercel/blob": 2.8.0` to the catalog in Task 4.
- Only refs of these shapes are ever published: `main`, `release/X.Y`, `vX.Y.Z`; anything else fails validation before checkout.
  A tag is published once; an existing `tag_<X-Y-Z>` item stops the run unless `force` is set.
- The publisher builds exactly one version per run on `depot-ubuntu-22.04-4`, with `concurrency: publish-<ref>` and `cancel-in-progress: true`.
- Archive prefixes are `versions/<id>/<sha>/` where `<sha>` is the content commit; every upload ends with `_publish.json` listing each uploaded path, its SHA-256, its content type, and the engine commit.
- The manifest write is one `PATCH` carrying the version item (with `deployment` = store origin plus prefix, `sha`, `engine`), the `support` item every run, and `mainline` when the version is the root; it happens only after read-back verification succeeds.
- Item shapes: line `{ id, label, ref, sha, engine, deployment, publishedAt }`, tag `{ id, line, ref, sha, engine, deployment, publishedAt, releasedAt?, releaseUrl? }`, dev `{ id: "main", ref: "main", sha, engine, deployment, publishedAt }`; keys via `lineKey`, `tagKey`, `DEV_KEY`, `MAINLINE_KEY`, `SUPPORT_KEY`.
- Response headers the router sets on archive responses are exactly the `/(.*)` and `/(.*).svg` header sets in `apps/docs/vercel.json` (`X-Content-Type-Options`, `Referrer-Policy`, `Content-Security-Policy`), plus `Cache-Control: public, max-age=31536000, immutable` for `_next/static/` paths and `public, max-age=60` otherwise.
- Secrets never appear in logs: tokens travel in environment variables, `set -euo pipefail` everywhere, no `set -x`.
- The stitched production site (`coder-docs`) is untouched; the live router keeps serving `deployment` origins without a path prefix exactly as today for any item that still points at a Vercel deployment (the seeded manifest), before and after Task 5.

---

## File structure

```
packages/docs-manifest/
  src/items.ts                      deployment may carry a path prefix; optional engine on every item
  src/route.ts                      objectPath mapping (directory -> index.html, bare page -> redirect)
  src/items.test.ts, src/route.test.ts
apps/router/
  lib/archive.ts                    isArchiveDeployment, archiveKey, responseHeadersFor, serveArchive
  lib/archive.test.ts
  proxy.ts                          archive branch beside the existing rewrite branch
  proxy.test.ts                     extended
  package.json                      @vercel/blob dependency
apps/docs/
  scripts/single-version.mjs        singleVersionFromEnv, versionAssetPrefix, normalizeBasePath (pure)
  scripts/single-version.test.mjs
  lib/versions.ts                   realVersions export; single-version override
  next.config.mjs                   basePath and assetPrefix from env
  app/[[...slug]]/layout.tsx        search.from under the version prefix; basePath to the switcher
  scripts/sync-docs.mjs             DOCS_ROOT single-version sync via createLocalTreeProvider
  scripts/archive-layout.mjs        lay the export out as the URL tree with _publish.json
  scripts/archive-layout-helpers.mjs   layoutPlan, contentTypeFor, buildPublishIndex (pure)
  scripts/archive-layout-helpers.test.mjs
  scripts/single-version.e2e.mjs    fixture build in single-version mode, root and non-root
  scripts/publish/plan.mjs          ref -> publish plan JSON; --env; --previous-mainline
  scripts/publish/plan.test.mjs
  scripts/publish/items.mjs         plan + prefix + sha + engine -> manifest items file
  scripts/publish/items.test.mjs
  scripts/publish/upload.mjs        upload the layout to versions/<id>/<sha>/ with the Blob SDK
  scripts/publish/verify.mjs        read the landing page and search index back and compare hashes
  scripts/publish/mirror.mjs        assemble /versions.json from the store and upload to the public mirror
  scripts/publish/mirror.test.mjs
  scripts/publish/cleanup.mjs       delete unreferenced prefixes older than seven days (never tags)
  scripts/publish/cleanup.test.mjs
  scripts/publish/reconcile.mjs     compare GitHub refs with the manifest; classify drift
  scripts/publish/reconcile.test.mjs
  package.json                      archive:layout, publish:*, test:publish, test:e2e:single scripts
.github/workflows/publish-version.yml, republish-lines.yml, backfill-versions.yml, reconcile-versions.yml
docs/superpowers/upstream/coder-coder-docs-publish-branches.yml and -tags.yml   trigger workflows for coder/coder (not run here; split in the final fix wave because GitHub ANDs `paths` with `tags` in one push block)
apps/docs/README.md, apps/router/README.md, ARCHITECTURE.md, packages/docs-manifest/README.md
pnpm-workspace.yaml                 catalog: @vercel/blob
```

---

### Task 1: Single-version selection, base path, and asset prefix

**Files:**
- Create: `apps/docs/scripts/single-version.mjs`
- Modify: `apps/docs/lib/versions.ts`, `apps/docs/next.config.mjs`
- Test: `apps/docs/scripts/single-version.test.mjs`

**Interfaces:**
- Consumes: `DocVersion` from `@coder/docs-config`; `versionPrefix(version)` from `@coder/docs-next/version-routing` (returns `[]` for `latest`, otherwise `["@<id>"]`).
- Produces (pure, from `single-version.mjs`): `singleVersionFromEnv(env): DocVersion | undefined`; `normalizeBasePath(value): string`; `versionAssetPrefix(version, basePath): string | undefined`; and `realVersions: DocVersion[]` exported from `lib/versions.ts`.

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
| `DOCS_SOURCE_REPO` | `https://github.com/coder/coder` | Repository for "edit this page" source links |
| `DOCS_ENGINE_SHA` | 40-hex | The docs-engine commit doing the build (Task 3) |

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
// lib/versions.ts, next.config.mjs, and the publisher scripts.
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
 * id so the router serves the request from that version's archive prefix.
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

and add `import { singleVersionFromEnv } from "../scripts/single-version.mjs";` to the imports.

`apps/docs/next.config.mjs`:

```js
import { createMDX } from "fumadocs-mdx/next";
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "./scripts/single-version.mjs";

const withMDX = createMDX();

// The publisher builds one version under an optional base path (/beta-docs
// for the beta). Next writes the export as if at the root; scripts/archive-layout.mjs
// lays it out under the base path and puts this version's _next/ under the
// asset prefix so the router serves asset requests from this version's prefix.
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
Expected: 6 new tests pass; typecheck and lint clean; existing app tests unchanged.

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
- Test: `apps/docs/scripts/sync-helpers.test.mjs` (extend); the e2e in Task 3 covers the build

**Interfaces:**
- Consumes: Task 1 helpers; `createLocalTreeProvider({ docsRoot, version })` from `@coder/docs-sources`; `syncDocSource` from `@coder/docs-build`; the `DocsShell` provider options (`search.from`) from `@coder/docs-next`.
- Produces: `sync-docs.mjs` honours `DOCS_ROOT` in single-version mode; the layout points the search client at `${assetPrefix ?? basePath}/api/search` and passes `basePath` to the switcher.

- [ ] **Step 1: Extend the sync script**

In `apps/docs/scripts/sync-docs.mjs`, after `assertDeployHasCorpus(process.env);`, replace the provider construction:

```js
import { createGitRefsProvider, createLocalTreeProvider } from "@coder/docs-sources";
import { singleVersionFromEnv } from "./single-version.mjs";

const single = singleVersionFromEnv(process.env);
let provider;
if (single) {
  const docsRoot = process.env.DOCS_ROOT;
  if (!docsRoot) throw new Error("single-version mode (DOCS_VERSION_ID) needs DOCS_ROOT, the docs/ tree to sync");
  provider = createLocalTreeProvider({ docsRoot, version: single });
  console.log(`[sync] corpus: local tree at ${docsRoot} as version ${single.id} (${single.ref})`);
} else {
  const repo = process.env.DOCS_REPO ?? (await ensureFixtureRepo());
  console.log(`[sync] corpus: git ${redactRepoUrl(repo)} (${versions.map((v) => v.ref).join(", ")})`);
  provider = createGitRefsProvider({ repo, versions, cacheDir });
}
```

Keep the loop unchanged: `versions` is the one-element list, `strict` stays `Boolean(version.latest) || version.channel === "development"`, the slug manifest holds the one version.
Pass `process.env.DOCS_REPO ?? process.env.DOCS_SOURCE_REPO` to `githubBlobSourceLink` so source links work when the corpus arrives through `DOCS_ROOT`.

- [ ] **Step 2: Point search and the switcher at the version's paths**

In `apps/docs/app/[[...slug]]/layout.tsx`, compute once at module scope:

```tsx
import { normalizeBasePath, singleVersionFromEnv, versionAssetPrefix } from "../../scripts/single-version.mjs";

// The static search index is emitted at api/search and, off the root, placed
// under this version's prefix by scripts/archive-layout.mjs so the router
// serves it from this version's archive prefix; the client fetches that path.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const single = singleVersionFromEnv(process.env);
const searchFrom = `${(single && versionAssetPrefix(single, basePath)) ?? basePath}/api/search`;
```

Render `DocsShell` with `providerOptions={{ search: { from: searchFrom } }}` (read `packages/docs-next/src/shell.tsx` for the exact prop name on this branch; the value must reach fumadocs' `search.options.api`) and pass `basePath` as the last argument of `versionSwitcherOptions(...)`.

- [ ] **Step 3: Unit test for the source-link fallback**

Read `githubBlobSourceLink` in `apps/docs/scripts/sync-helpers.mjs`, then append a test to `sync-helpers.test.mjs` asserting that `githubBlobSourceLink("https://github.com/coder/coder", "release/2.36")` yields a link builder or string that contains `coder/coder` and `release/2.36`, and that `githubBlobSourceLink(undefined, "release/2.36")` yields `undefined`, matching the helper's real return shape.

- [ ] **Step 4: Run a single-version fixture sync by hand**

From `apps/docs`:

```bash
DOCS_VERSION_ID=0.1 DOCS_VERSION_REF=release/0.1 DOCS_ROOT=$PWD/fixtures/docs node --import tsx scripts/sync-docs.mjs
head -5 .generated/slug-manifest.json
```

Expected: one version synced from the local tree; the slug manifest has a single `"0.1"` key.
Then run `pnpm --filter @coder/docs-site sync` to confirm the multi-version path is unchanged.

- [ ] **Step 5: Typecheck, lint, test, commit**

Run: `pnpm --filter @coder/docs-site typecheck && pnpm --filter @coder/docs-site lint && pnpm --filter @coder/docs-site test`

```bash
git add apps/docs/scripts/sync-docs.mjs apps/docs/scripts/sync-helpers.test.mjs "apps/docs/app/[[...slug]]/layout.tsx"
git commit -m "feat(docs-site): sync one version from a docs tree and search its own index

Assisted-by: AI"
```

---

### Task 3: Archive layout and the single-version e2e

**Files:**
- Create: `apps/docs/scripts/archive-layout.mjs`, `apps/docs/scripts/archive-layout-helpers.mjs`, `apps/docs/scripts/single-version.e2e.mjs`
- Modify: `apps/docs/package.json` (scripts `archive:layout`, `test:e2e:single`), `apps/docs/.gitignore` (`.archive/`), `.github/workflows/ci.yml` (run the new e2e after the existing one)
- Test: `apps/docs/scripts/archive-layout-helpers.test.mjs`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces (pure, from `archive-layout-helpers.mjs`): `layoutPlan({ basePath, assetPrefix, files }): { moves: { from: string; to: string }[] }`; `contentTypeFor(path): string`; `buildPublishIndex({ engine, entries }): PublishIndex` where `PublishIndex = { version: 1; engine: string; files: { path: string; sha256: string; contentType: string; bytes: number }[] }`.
  The script writes `.archive/<to>` for every move and `.archive/_publish.json`.

Layout rule: every exported file `f` lands at `<basePath>/f`; when `assetPrefix` differs from `basePath` (a non-root version) the files under `_next/` and the `api/search` file land at `<assetPrefix>/...` instead.
Paths in `.archive/` are relative, without a leading slash, and are exactly the object pathnames the publisher uploads under `versions/<id>/<sha>/`.

Content types: `.html` `text/html; charset=utf-8`, `.txt` `text/plain; charset=utf-8`, `.js` and `.mjs` `text/javascript; charset=utf-8`, `.css` `text/css; charset=utf-8`, `.json` and the extensionless `api/search` `application/json; charset=utf-8`, `.svg` `image/svg+xml`, `.png` `image/png`, `.jpg`/`.jpeg` `image/jpeg`, `.gif` `image/gif`, `.webp` `image/webp`, `.ico` `image/x-icon`, `.woff2` `font/woff2`, `.woff` `font/woff`, `.xml` `application/xml`, `.webmanifest` `application/manifest+json`, anything else `application/octet-stream`.

- [ ] **Step 1: Write the failing tests**

`apps/docs/scripts/archive-layout-helpers.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPublishIndex, contentTypeFor, layoutPlan } from "./archive-layout-helpers.mjs";

const files = ["index.html", "admin/index.html", "admin/index.txt", "_next/static/chunks/a.js", "api/search", "images/logo.svg", "404.html"];

test("root version, no base path: files keep their paths", () => {
  const plan = layoutPlan({ basePath: "", assetPrefix: undefined, files });
  assert.deepEqual(plan.moves.map((m) => m.to), files);
});

test("root version under a base path: everything moves under it", () => {
  const plan = layoutPlan({ basePath: "/beta-docs", assetPrefix: "/beta-docs", files });
  assert.deepEqual(plan.moves.map((m) => m.to), files.map((f) => `beta-docs/${f}`));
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
  assert.throws(() => layoutPlan({ basePath: "", assetPrefix: "/@2.36", files: ["api/search", "@2.36/api/search"] }), /collide/);
});

test("content types follow the extension, with the search index as JSON", () => {
  assert.equal(contentTypeFor("admin/index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/@2.36/api/search"), "application/json; charset=utf-8");
  assert.equal(contentTypeFor("_next/static/chunks/a.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("images/logo.svg"), "image/svg+xml");
  assert.equal(contentTypeFor("fonts/x.woff2"), "font/woff2");
  assert.equal(contentTypeFor("weird.bin"), "application/octet-stream");
});

test("the publish index records every file with its hash and type", () => {
  const index = buildPublishIndex({
    engine: "0123456789abcdef0123456789abcdef01234567",
    entries: [{ path: "beta-docs/index.html", sha256: "a".repeat(64), bytes: 10 }],
  });
  assert.deepEqual(index, {
    version: 1,
    engine: "0123456789abcdef0123456789abcdef01234567",
    files: [{ path: "beta-docs/index.html", sha256: "a".repeat(64), bytes: 10, contentType: "text/html; charset=utf-8" }],
  });
  assert.throws(() => buildPublishIndex({ engine: "short", entries: [] }), /engine/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --test scripts/archive-layout-helpers.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the helpers and the script**

`apps/docs/scripts/archive-layout-helpers.mjs`:

```js
// Layout of a single-version export as the exact URL tree the router serves
// from the archive, plus the publish index the publisher uploads beside it.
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

const TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".xml", "application/xml"],
  [".webmanifest", "application/manifest+json"],
]);

/** The content type an object is uploaded and served with. */
export function contentTypeFor(path) {
  if (path === "api/search" || path.endsWith("/api/search")) return "application/json; charset=utf-8";
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const ext = dot > slash ? path.slice(dot).toLowerCase() : "";
  return TYPES.get(ext) ?? "application/octet-stream";
}

/** `_publish.json`: what a prefix contains, so a read-back can prove it. */
export function buildPublishIndex({ engine, entries }) {
  if (!/^[0-9a-f]{40}$/.test(engine)) throw new Error(`engine must be a 40-hex commit: ${engine}`);
  return {
    version: 1,
    engine,
    files: entries.map(({ path, sha256, bytes }) => ({ path, sha256, bytes, contentType: contentTypeFor(path) })),
  };
}
```

`apps/docs/scripts/archive-layout.mjs`:

```js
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
```

Add to `apps/docs/package.json` scripts: `"archive:layout": "node scripts/archive-layout.mjs"` and `"test:e2e:single": "node --import tsx scripts/single-version.e2e.mjs"`.
Add `.archive/` to `apps/docs/.gitignore`.

- [ ] **Step 4: Write the end-to-end check**

`apps/docs/scripts/single-version.e2e.mjs`:

```js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const run = (args, env) => {
  const result = spawnSync("pnpm", args, { cwd: appDir, env: { ...process.env, ...env }, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${args.join(" ")} failed`);
};
const listFiles = async (dir) =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));

async function buildSingle(env) {
  run(["run", "sync"], env);
  run(["run", "build"], env); // one pass through build-versions.mjs
  run(["run", "archive:layout"], env);
  return path.join(appDir, ".archive");
}

const fixture = {
  DOCS_ROOT: path.join(appDir, "fixtures", "docs"),
  DOCS_SOURCE_REPO: "https://github.com/coder/coder",
  DOCS_ENGINE_SHA: "0123456789abcdef0123456789abcdef01234567",
};

// Non-root line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.1", DOCS_VERSION_REF: "release/0.1", DOCS_VERSION_CHANNEL: "stable", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/@0.1/admin/index.html"), "page under base path and version prefix");
  assert.ok(files.some((f) => f.startsWith("beta-docs/@0.1/_next/static/")), "_next under the version prefix");
  assert.ok(files.includes("beta-docs/@0.1/api/search"), "search index under the version prefix");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/_next/")), "no unprefixed _next");
  const html = await readFile(path.join(out, "beta-docs", "@0.1", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/@0\.1\/_next\/static\//, "asset URLs carry the asset prefix");
  assert.doesNotMatch(html, /"\/_next\/static\//, "no root-relative asset URLs");
  assert.match(html, /\/beta-docs\/@0\.1\/api\/search/, "search client fetches the versioned index");
  const index = JSON.parse(await readFile(path.join(out, "_publish.json"), "utf8"));
  assert.equal(index.version, 1);
  assert.equal(index.files.length, files.length - 1, "index lists every file but itself");
  assert.equal(index.files.find((f) => f.path === "beta-docs/@0.1/api/search")?.contentType, "application/json; charset=utf-8");
}

// Root (mainline) line under the beta base path.
{
  const out = await buildSingle({ ...fixture, DOCS_VERSION_ID: "0.2", DOCS_VERSION_REF: "release/0.2", DOCS_VERSION_CHANNEL: "mainline", DOCS_VERSION_ROOT: "1", DOCS_BASE_PATH: "/beta-docs" });
  const files = await listFiles(out);
  assert.ok(files.includes("beta-docs/admin/index.html"), "root pages under the base path only");
  assert.ok(files.some((f) => f.startsWith("beta-docs/_next/static/")), "_next under the base path");
  assert.ok(files.includes("beta-docs/api/search"), "search index at the base path");
  assert.ok(!files.some((f) => f.startsWith("beta-docs/@0.2/")), "no version prefix for the root version");
  const html = await readFile(path.join(out, "beta-docs", "admin", "index.html"), "utf8");
  assert.match(html, /\/beta-docs\/_next\/static\//);
}

console.log("single-version e2e: ok");
```

`build-versions.mjs` handles a one-version list as a single pass and copies `public/` into `out/`; if its page-count assertion or the stranded-hold guard misbehaves with one version, fix that script minimally rather than bypassing it.

- [ ] **Step 5: Run everything**

Run: `cd apps/docs && node --test scripts/archive-layout-helpers.test.mjs && pnpm run test:e2e:single && pnpm run lint && pnpm run typecheck`
Expected: 7 unit tests pass; the e2e prints `single-version e2e: ok`; lint and typecheck clean.
Add a CI step after the existing `test:e2e`: `pnpm --filter @coder/docs-site test:e2e:single`.

- [ ] **Step 6: Commit**

```bash
git add apps/docs/scripts/archive-layout.mjs apps/docs/scripts/archive-layout-helpers.mjs apps/docs/scripts/archive-layout-helpers.test.mjs apps/docs/scripts/single-version.e2e.mjs apps/docs/package.json apps/docs/.gitignore .github/workflows/ci.yml
git commit -m "feat(docs-site): archive layout for a single version with a publish index

Assisted-by: AI"
```

---

### Task 4: Manifest schema: deployment prefixes, the engine commit, and object paths

**Files:**
- Modify: `packages/docs-manifest/src/items.ts`, `packages/docs-manifest/src/route.ts`, `packages/docs-manifest/README.md`, `pnpm-workspace.yaml`
- Test: `packages/docs-manifest/src/items.test.ts`, `packages/docs-manifest/src/route.test.ts`

**Interfaces:**
- Produces: `deploymentUrl` accepts `https://host` or `https://host/prefix/path` (no trailing slash, no query or fragment, no `//` in the path); `engine?: string` (40-hex) on `lineItemSchema`, `tagItemSchema`, `devItemSchema`; `resolveRoute` unchanged in shape (`{ deployment, path, versionId }`; the router in Task 5 concatenates `deployment + path`); new pure export `objectPath(pathname): { kind: "object"; key: string } | { kind: "redirect"; location: string }`.

`objectPath` rules: a path ending in `/` maps to `<path>index.html`; a path whose last segment has no `.` maps to a redirect to `<path>/`, except `api/search`, which is a file; any other path maps to itself; keys have no leading slash.

- [ ] **Step 1: Write the failing tests**

Add to `packages/docs-manifest/src/items.test.ts`:

```ts
test("a deployment may carry a path prefix, but no trailing slash, query, or fragment", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  const prefixed = "https://store.private.blob.vercel-storage.com/versions/2.37/22f4284f8fa67bc3af6fc38e0079616d39128566";
  assert.equal(parseManifestItems({ [lineKey("2.37")]: { ...base, deployment: prefixed } }).lines.get("2.37")?.deployment, prefixed);
  for (const bad of [`${prefixed}/`, `${prefixed}?x=1`, `${prefixed}#f`, "https://store.private.blob.vercel-storage.com/versions//x"]) {
    assert.throws(() => parseManifestItems({ [lineKey("2.37")]: { ...base, deployment: bad } }), ManifestParseError, bad);
  }
});

test("items may record the engine commit that built them", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  const engine = "abcdefabcdefabcdefabcdefabcdefabcdefabcd";
  assert.equal(parseManifestItems({ [lineKey("2.37")]: { ...base, engine } }).lines.get("2.37")?.engine, engine);
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: { ...base, engine: "short" } }), ManifestParseError);
});
```

Add to `packages/docs-manifest/src/route.test.ts`:

```ts
import { objectPath } from "./route.js";

test("a deployment prefix is preserved in the resolution", () => {
  const prefixed = "https://store.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const item = { ...(fixtureItems[lineKey("2.36")] as Record<string, unknown>), deployment: prefixed };
  const manifest = parseManifestItems({ ...fixtureItems, [lineKey("2.36")]: item });
  assert.deepEqual(resolveRoute("/@2.36/admin/", manifest), { deployment: prefixed, path: "/@2.36/admin/", versionId: "2.36" });
});

test("objectPath maps directories to index.html, redirects bare page paths, and leaves files alone", () => {
  assert.deepEqual(objectPath("/"), { kind: "object", key: "index.html" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin/"), { kind: "object", key: "beta-docs/@2.36/admin/index.html" });
  assert.deepEqual(objectPath("/beta-docs/@2.36/admin"), { kind: "redirect", location: "/beta-docs/@2.36/admin/" });
  assert.deepEqual(objectPath("/beta-docs/_next/static/chunks/a.js"), { kind: "object", key: "beta-docs/_next/static/chunks/a.js" });
  assert.deepEqual(objectPath("/beta-docs/api/search"), { kind: "object", key: "beta-docs/api/search" });
  assert.deepEqual(objectPath("/beta-docs/admin/index.txt"), { kind: "object", key: "beta-docs/admin/index.txt" });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement**

In `items.ts`, replace `deploymentUrl` and add `engine`:

```ts
/**
 * Where a version is served from: an https origin (a Vercel deployment) or an
 * origin plus the immutable archive prefix (`https://<store>/versions/2.36/<sha>`).
 * No trailing slash, query, fragment, or empty path segment, so the router can
 * append the request path directly.
 */
const deploymentUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return url.search === "" && url.hash === "" && !value.endsWith("/") && !url.pathname.includes("//");
}, "deployment must be an https origin, optionally with a path prefix, and no trailing slash");

const engineSha = z.string().regex(SHA).optional();
```

and add `engine: engineSha,` to the three item schemas.
In `route.ts`, add:

```ts
export type ObjectPath = { kind: "object"; key: string } | { kind: "redirect"; location: string };

/**
 * From a request path to the archive object that serves it. A directory path
 * serves its index.html; a page path without a trailing slash redirects to
 * the directory form (the export is built with trailingSlash: true); files,
 * including the extensionless api/search index, map to themselves.
 */
export function objectPath(pathname: string): ObjectPath {
  if (pathname.endsWith("/")) return { kind: "object", key: `${pathname.slice(1)}index.html` };
  const segments = pathname.split("/");
  const last = segments[segments.length - 1] ?? "";
  const isSearchIndex = last === "search" && segments[segments.length - 2] === "api";
  if (!last.includes(".") && !isSearchIndex) return { kind: "redirect", location: `${pathname}/` };
  return { kind: "object", key: pathname.slice(1) };
}
```

In `README.md`, extend the store layout table with `engine` and add: "`deployment` is an https origin, optionally with a path prefix such as the Blob archive's `versions/<id>/<sha>`, and never a trailing slash."
Add `"@vercel/blob": 2.8.0` to the `catalog:` block of `pnpm-workspace.yaml`.

- [ ] **Step 4: Run, commit**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint && pnpm --filter @coder/docs-manifest build`

```bash
git add packages/docs-manifest pnpm-workspace.yaml pnpm-lock.yaml
git commit -m "feat(docs-manifest): deployment path prefixes, engine commits, and object path mapping

Assisted-by: AI"
```

---

### Task 5: The router serves the Blob archive

**Files:**
- Create: `apps/router/lib/archive.ts`
- Modify: `apps/router/proxy.ts`, `apps/router/package.json` (`@vercel/blob: catalog:`), `apps/router/README.md`
- Test: `apps/router/lib/archive.test.ts`, `apps/router/proxy.test.ts` (extend)

**Interfaces:**
- Consumes: `resolveRoute`, `objectPath`, `RouteTarget` (Task 4); `get` from `@vercel/blob` (`get(pathname, { access: "private", ifNoneMatch? })` resolving to `{ statusCode, stream, blob: { contentType, etag, size } } | null`; confirm the exact field names in `node_modules/@vercel/blob/dist/index.d.ts` before relying on them); the existing rewrite path for Vercel-deployment items.
- Produces:
  - `isArchiveDeployment(deployment: string): boolean` (host ends with `.blob.vercel-storage.com`).
  - `archiveKey(target: RouteTarget): ObjectPath` combining the deployment's path prefix (without its origin) with `objectPath(target.path)`.
  - `responseHeadersFor(key: string, contentType: string): Headers` applying the security header sets and the cache rule from Global Constraints.
  - `serveArchive(target, request, deps: { get }): Promise<Response | null>`: 308 for redirects, `null` on a miss (the proxy falls through to the router's 404), 304 when `If-None-Match` matches the blob's ETag, else 200 streaming the object with `Content-Type` from the blob, `ETag`, and the headers above.
  - `archiveGet()` and `setArchiveGetForTests(get | undefined)` as the test seam.

The store is connected to the router project, so the SDK authenticates with OIDC; the router sets no token variable.

- [ ] **Step 1: Write the failing tests**

`apps/router/lib/archive.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveKey, isArchiveDeployment, responseHeadersFor, serveArchive } from "./archive.js";

const deployment = "https://abc123.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";

test("archive deployments are recognised by host", () => {
  assert.equal(isArchiveDeployment(deployment), true);
  assert.equal(isArchiveDeployment("https://coder-docs-prod.coderite.app"), false);
});

test("archiveKey joins the prefix and the object path", () => {
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" }), {
    kind: "object",
    key: "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html",
  });
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin", versionId: "2.36" }), {
    kind: "redirect",
    location: "/beta-docs/@2.36/admin/",
  });
});

test("response headers carry the security set and the cache rule", () => {
  const asset = responseHeadersFor("versions/x/_next/static/chunks/a.js", "text/javascript; charset=utf-8");
  assert.equal(asset.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(asset.get("x-content-type-options"), "nosniff");
  assert.match(asset.get("content-security-policy") ?? "", /script-src 'self' 'unsafe-inline'/);
  const page = responseHeadersFor("versions/x/beta-docs/admin/index.html", "text/html; charset=utf-8");
  assert.equal(page.get("cache-control"), "public, max-age=60");
  const svg = responseHeadersFor("versions/x/beta-docs/images/logo.svg", "image/svg+xml");
  assert.match(svg.get("content-security-policy") ?? "", /^sandbox; frame-ancestors 'self'$/);
});

function fakeGet(store: Record<string, { body: string; contentType: string; etag: string }>) {
  const calls: { pathname: string; options: unknown }[] = [];
  const get = async (pathname: string, options: { ifNoneMatch?: string }) => {
    calls.push({ pathname, options });
    const hit = store[pathname];
    if (!hit) return null;
    const blob = { contentType: hit.contentType, etag: hit.etag, size: hit.body.length };
    if (options.ifNoneMatch === hit.etag) return { statusCode: 304, stream: null, blob };
    return { statusCode: 200, stream: new Blob([hit.body]).stream(), blob };
  };
  return { get: get as never, calls };
}

test("serveArchive streams an object with headers, honours If-None-Match, redirects, and misses", async () => {
  const key = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get } = fakeGet({ [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' } });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const ok = await serveArchive(target, new Request("https://docs.example/beta-docs/@2.36/admin/"), { get });
  assert.equal(ok?.status, 200);
  assert.equal(ok?.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(ok?.headers.get("etag"), '"e1"');
  assert.equal(await ok?.text(), "<html>ok</html>");
  const notModified = await serveArchive(target, new Request("https://docs.example/x", { headers: { "if-none-match": '"e1"' } }), { get });
  assert.equal(notModified?.status, 304);
  const redirect = await serveArchive({ ...target, path: "/beta-docs/@2.36/admin" }, new Request("https://docs.example/x"), { get });
  assert.equal(redirect?.status, 308);
  assert.equal(redirect?.headers.get("location"), "/beta-docs/@2.36/admin/");
  const miss = await serveArchive({ ...target, path: "/beta-docs/@2.36/nope/" }, new Request("https://docs.example/x"), { get });
  assert.equal(miss, null);
});
```

Extend `apps/router/proxy.test.ts` with a manifest whose line `2.36` deployment is an archive prefix and assert, with `setArchiveGetForTests(fakeGet)`, that `proxy()` returns the streamed 200 for `/@2.36/admin/` while `/admin/` (mainline on a Vercel deployment) is still a rewrite.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-router test`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

`apps/router/lib/archive.ts`:

```ts
import { type ObjectPath, type RouteTarget, objectPath } from "@coder/docs-manifest";
import { get as blobGet } from "@vercel/blob";

type Getter = typeof blobGet;
let getOverride: Getter | undefined;
/** Test seam: replace the Blob getter (pass undefined to restore the SDK). */
export function setArchiveGetForTests(replacement: Getter | undefined): void {
  getOverride = replacement;
}
export function archiveGet(): Getter {
  return getOverride ?? blobGet;
}

export function isArchiveDeployment(deployment: string): boolean {
  return new URL(deployment).hostname.endsWith(".blob.vercel-storage.com");
}

export function archiveKey(target: RouteTarget): ObjectPath {
  const mapped = objectPath(target.path);
  if (mapped.kind === "redirect") return mapped;
  const prefix = new URL(target.deployment).pathname.replace(/^\/+/, "");
  return { kind: "object", key: prefix ? `${prefix}/${mapped.key}` : mapped.key };
}

const SECURITY: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
};
const SVG_CSP = "sandbox; frame-ancestors 'self'";

export function responseHeadersFor(key: string, contentType: string): Headers {
  const headers = new Headers(SECURITY);
  if (key.endsWith(".svg")) headers.set("content-security-policy", SVG_CSP);
  headers.set("content-type", contentType);
  headers.set("cache-control", key.includes("/_next/static/") ? "public, max-age=31536000, immutable" : "public, max-age=60");
  return headers;
}

/**
 * Serve a request from the private archive. Returns null on a miss so the
 * proxy falls through to the router's 404 page.
 */
export async function serveArchive(target: RouteTarget, request: Request, deps: { get: Getter }): Promise<Response | null> {
  const mapped = archiveKey(target);
  if (mapped.kind === "redirect") return new Response(null, { status: 308, headers: { location: mapped.location } });
  const ifNoneMatch = request.headers.get("if-none-match") ?? undefined;
  const result = await deps.get(mapped.key, { access: "private", ...(ifNoneMatch ? { ifNoneMatch } : {}) });
  if (!result) return null;
  const headers = responseHeadersFor(mapped.key, result.blob.contentType);
  headers.set("etag", result.blob.etag);
  if (result.statusCode === 304 || !result.stream) return new Response(null, { status: 304, headers });
  return new Response(result.stream, { status: 200, headers });
}
```

In `apps/router/proxy.ts`, resolve the route once and branch:

```ts
const target = resolveRoute(request.nextUrl.pathname, manifest, { basePath });
if (target && isArchiveDeployment(target.deployment)) {
  const served = await serveArchive(target, request, { get: archiveGet() });
  return served ?? NextResponse.next();
}
// otherwise the existing planRewrite path for Vercel-deployment items
```

Keep the `//`/backslash rejection (inside `resolveRoute`), the own-route handling, and the 503 path unchanged.
Add `"@vercel/blob": "catalog:"` to `apps/router/package.json`.

- [ ] **Step 4: README and verification**

In `apps/router/README.md` add "Serving the Blob archive": recognised by host, key mapping, redirects, headers, cache rule, OIDC through the connected store, and that items pointing at Vercel deployments still rewrite as before.
Run: `pnpm --filter @coder/docs-router test && pnpm --filter @coder/docs-router typecheck && pnpm --filter @coder/docs-router lint && pnpm --filter @coder/docs-router build`, and root `pnpm build`.

- [ ] **Step 5: Commit**

```bash
git add apps/router pnpm-lock.yaml
git commit -m "feat(router): serve versions from the private Blob archive with mapped paths and headers

Assisted-by: AI"
```

---

### Task 6: Publisher helpers (plan, items, upload, verify, mirror, cleanup)

**Files:**
- Modify: `apps/docs/package.json` (dependencies `@vercel/blob: catalog:`, `@coder/docs-manifest: workspace:*`; scripts `publish:plan`, `publish:items`, `publish:upload`, `publish:verify`, `publish:mirror`, `publish:cleanup`, `test:publish` chained into `test`)
- Create: `apps/docs/scripts/publish/plan.mjs`, `items.mjs`, `upload.mjs`, `verify.mjs`, `mirror.mjs`, `cleanup.mjs`
- Test: `plan.test.mjs`, `items.test.mjs`, `mirror.test.mjs`, `cleanup.test.mjs`

**Interfaces:**
- Consumes: `realVersions` (Task 1); `lineKey`, `tagKey`, `DEV_KEY`, `MAINLINE_KEY`, `SUPPORT_KEY`, `deriveSupportMatrix`, `parseManifestItems`, `assembleVersionsDocument`, `readManifestItems` from `@coder/docs-manifest`; `put`, `get`, `list`, `del` from `@vercel/blob` (confirm `list()`'s folded-mode field names, `folders`, `hasMore`, `cursor`, `blobs[].uploadedAt`, in the installed type declarations).
- Produces:
  - `planPublish(ref, versions): PublishPlan` with `PublishPlan = { kind: "line" | "tag" | "dev"; id; label; ref; line?; root: boolean; mainline: string; support: Record<string, string>; channel? }`; `publishEnv(plan)`; `previousMainline(items, newMainline, versions): string | undefined` (the highest line other than `newMainline` that is in the support matrix and present in the store); CLI `plan.mjs [--env] <ref>` and `plan.mjs --previous-mainline <id>`.
  - `archivePrefix({ id, sha }): string` = `versions/<id>/<sha>` (in `upload.mjs`).
  - `buildPublishItems({ plan, sha, engine, deployment, publishedAt, release? })`; CLI `items.mjs --plan --sha --engine --deployment [--release] --out`.
  - `upload.mjs --dir .archive --prefix versions/<id>/<sha> [--overwrite]`: uploads every file (concurrency 16, `access: "private"`, `addRandomSuffix: false`, `allowOverwrite` only with `--overwrite`, `contentType` from `_publish.json`, `cacheControlMaxAge` 31536000 for `_next/static/` else 60), then `_publish.json` last; prints the store origin from the first `put` result so the workflow composes `deployment`.
  - `verify.mjs --prefix <prefix> --plan plan.json`: reads `_publish.json` back with `get(..., { access: "private", useCache: false })`, then the landing page and search index, and compares SHA-256 to the index; exits non-zero on any mismatch or miss.
  - `mirrorVersions({ items, now })` (pure) and CLI `mirror.mjs` uploading `versions.json` to the public mirror store with `BLOB_READ_WRITE_TOKEN_MIRROR`.
  - `referencedPrefixes(items): Set<string>`, `planCleanup({ prefixes, referenced, now, graceMs }): string[]` (pure; never a tag prefix) and CLI `cleanup.mjs [--dry-run]`.

- [ ] **Step 1: Write the failing tests**

`plan.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { planPublish, previousMainline, publishEnv } from "./plan.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
  { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

test("a release branch is a line, the mainline line is root", () => {
  assert.deepEqual(planPublish("release/2.36", versions), {
    kind: "line", id: "2.36", label: "v2.36", ref: "release/2.36", root: false, mainline: "2.37",
    support: { "2.37": "mainline", "2.36": "stable", "2.29": "esr" }, channel: "stable",
  });
  assert.equal(planPublish("release/2.37", versions).root, true);
  assert.equal(planPublish("release/2.38", versions).channel, undefined);
});

test("a tag is frozen and names its line; main is the dev section", () => {
  const tag = planPublish("v2.36.4", versions);
  assert.deepEqual([tag.kind, tag.id, tag.line, tag.root], ["tag", "2.36.4", "2.36", false]);
  const dev = planPublish("main", versions);
  assert.deepEqual([dev.kind, dev.id, dev.channel], ["dev", "main", "development"]);
});

test("anything else is rejected", () => {
  for (const ref of ["v2.36.4-rc.1", "release/2", "feature/x", "refs/heads/main", "2.36"]) {
    assert.throws(() => planPublish(ref, versions), /not a publishable ref/, ref);
  }
});

test("publishEnv renders the build environment", () => {
  assert.deepEqual(publishEnv(planPublish("release/2.37", versions)), {
    DOCS_VERSION_ID: "2.37", DOCS_VERSION_LABEL: "v2.37", DOCS_VERSION_REF: "release/2.37", DOCS_VERSION_CHANNEL: "mainline", DOCS_VERSION_ROOT: "1",
  });
  assert.equal(publishEnv(planPublish("v2.36.4", versions)).DOCS_VERSION_ROOT, undefined);
});

test("previousMainline is the highest other supported line present in the store", () => {
  const sha = "a".repeat(40);
  const line = (id) => ({ id, label: `v${id}`, ref: `release/${id}`, sha, deployment: "https://x.private.blob.vercel-storage.com/versions/x/y", publishedAt: "2026-09-05T00:00:00Z" });
  const items = { ["line_2-37"]: line("2.37"), ["line_2-36"]: line("2.36"), ["line_2-29"]: line("2.29"), ["line_2-20"]: line("2.20"), mainline: "2.37" };
  assert.equal(previousMainline(items, "2.37", versions), "2.36");
  assert.equal(previousMainline({ ["line_2-37"]: line("2.37"), mainline: "2.37" }, "2.37", versions), undefined);
});
```

`items.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifestItems } from "@coder/docs-manifest";
import { buildPublishItems } from "./items.mjs";
import { planPublish } from "./plan.mjs";
import { archivePrefix } from "./upload.mjs";

const versions = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
];
const sha = "22f4284f8fa67bc3af6fc38e0079616d39128566";
const engine = "abcdefabcdefabcdefabcdefabcdefabcdefabcd";
const store = "https://abc123.private.blob.vercel-storage.com";
const publishedAt = "2026-09-05T10:00:00Z";

test("archivePrefix is versions/<id>/<sha>", () => {
  assert.equal(archivePrefix({ id: "2.36", sha }), `versions/2.36/${sha}`);
  assert.throws(() => archivePrefix({ id: "2.36", sha: "short" }), /sha/);
});

test("a line writes its item with the prefixed deployment, engine, and the support matrix", () => {
  const plan = planPublish("release/2.36", versions);
  const deployment = `${store}/${archivePrefix({ id: plan.id, sha })}`;
  const items = buildPublishItems({ plan, sha, engine, deployment, publishedAt });
  assert.deepEqual(Object.keys(items).sort(), ["line_2-36", "support"]);
  assert.deepEqual(items["line_2-36"], { id: "2.36", label: "v2.36", ref: "release/2.36", sha, engine, deployment, publishedAt });
  assert.equal(parseManifestItems(items).lines.get("2.36")?.deployment, deployment);
});

test("the mainline line also writes mainline; a tag carries release metadata; main writes dev_main", () => {
  const root = buildPublishItems({ plan: planPublish("release/2.37", versions), sha, engine, deployment: `${store}/versions/2.37/${sha}`, publishedAt });
  assert.equal(root.mainline, "2.37");
  const tag = buildPublishItems({
    plan: planPublish("v2.36.4", versions), sha, engine, deployment: `${store}/versions/2.36.4/${sha}`, publishedAt,
    release: { releasedAt: "2026-08-28T17:02:11Z", releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4" },
  });
  assert.equal(tag["tag_2-36-4"].releaseUrl, "https://github.com/coder/coder/releases/tag/v2.36.4");
  const dev = buildPublishItems({ plan: planPublish("main", versions), sha, engine, deployment: `${store}/versions/main/${sha}`, publishedAt });
  assert.deepEqual(dev.dev_main, { id: "main", ref: "main", sha, engine, deployment: `${store}/versions/main/${sha}`, publishedAt });
});

test("a deployment with a trailing slash is rejected before the write", () => {
  assert.throws(() => buildPublishItems({ plan: planPublish("main", versions), sha, engine, deployment: `${store}/versions/main/${sha}/`, publishedAt }), /deployment/);
});
```

`mirror.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { mirrorVersions } from "./mirror.mjs";

test("the mirror body is the assembled document without deployment URLs", () => {
  const { body, document } = mirrorVersions({
    items: {
      ["line_2-37"]: {
        id: "2.37", label: "v2.37", ref: "release/2.37",
        sha: "22f4284f8fa67bc3af6fc38e0079616d39128566",
        deployment: "https://abc123.private.blob.vercel-storage.com/versions/2.37/22f4284f8fa67bc3af6fc38e0079616d39128566",
        publishedAt: "2026-09-05T09:00:00Z",
      },
      mainline: "2.37",
    },
    now: new Date("2026-09-05T10:00:00Z"),
  });
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.mainline, "2.37");
  assert.equal(body, JSON.stringify(document));
  assert.equal(body.includes("blob.vercel-storage.com"), false);
});
```

`cleanup.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { planCleanup, referencedPrefixes } from "./cleanup.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-09-20T00:00:00Z");
const store = "https://abc123.private.blob.vercel-storage.com";

test("referenced prefixes come from every item's deployment", () => {
  const refs = referencedPrefixes({
    ["line_2-36"]: { id: "2.36", label: "v2.36", ref: "release/2.36", sha: "a".repeat(40), deployment: `${store}/versions/2.36/${"a".repeat(40)}`, publishedAt: "2026-09-01T00:00:00Z" },
    ["tag_2-36-4"]: { id: "2.36.4", line: "2.36", ref: "v2.36.4", sha: "b".repeat(40), deployment: `${store}/versions/2.36.4/${"b".repeat(40)}`, publishedAt: "2026-09-01T00:00:00Z" },
    mainline: "2.36",
  });
  assert.deepEqual([...refs].sort(), [`versions/2.36.4/${"b".repeat(40)}`, `versions/2.36/${"a".repeat(40)}`]);
});

test("only unreferenced prefixes older than the grace period are deleted", () => {
  const referenced = new Set([`versions/2.36/${"a".repeat(40)}`]);
  const prefixes = [
    { prefix: `versions/2.36/${"a".repeat(40)}`, uploadedAt: new Date(now.getTime() - 30 * day) },
    { prefix: `versions/2.36/${"c".repeat(40)}`, uploadedAt: new Date(now.getTime() - 8 * day) },
    { prefix: `versions/2.36/${"d".repeat(40)}`, uploadedAt: new Date(now.getTime() - 2 * day) },
    { prefix: `versions/2.36.4/${"b".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) },
  ];
  assert.deepEqual(planCleanup({ prefixes, referenced, now, graceMs: 7 * day }), [`versions/2.36/${"c".repeat(40)}`]);
});

test("a tag prefix is never deleted even when unreferenced", () => {
  const prefixes = [{ prefix: `versions/2.36.4/${"b".repeat(40)}`, uploadedAt: new Date(now.getTime() - 100 * day) }];
  assert.deepEqual(planCleanup({ prefixes, referenced: new Set(), now, graceMs: 0 }), []);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --import tsx --test "scripts/publish/*.test.mjs"`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `plan.mjs` and `items.mjs`**

`plan.mjs`:

```js
#!/usr/bin/env node
// From a coder/coder ref to what the publisher must build and write.
import { deriveSupportMatrix, parseManifestItems, readManifestItems } from "@coder/docs-manifest";
import { realVersions } from "../../lib/versions.ts";

const LINE = /^release\/(\d+\.\d+)$/;
const TAG = /^v(\d+\.\d+\.\d+)$/;

export function planPublish(ref, versions = realVersions) {
  const mainlineVersion = versions.find((version) => version.latest);
  if (!mainlineVersion) throw new Error("the version config has no latest version");
  const mainline = mainlineVersion.id;
  const support = deriveSupportMatrix(versions);
  const channelOf = (id) => versions.find((version) => version.id === id)?.channel;
  let plan;
  if (ref === "main") {
    plan = { kind: "dev", id: "main", label: "main", ref, root: false, channel: "development" };
  } else if (LINE.test(ref)) {
    const id = ref.match(LINE)[1];
    plan = { kind: "line", id, label: `v${id}`, ref, root: id === mainline, channel: channelOf(id) };
  } else if (TAG.test(ref)) {
    const id = ref.match(TAG)[1];
    plan = { kind: "tag", id, label: `v${id}`, ref, line: id.split(".").slice(0, 2).join("."), root: false };
  } else {
    throw new Error(`not a publishable ref (main, release/X.Y, or vX.Y.Z): ${JSON.stringify(ref)}`);
  }
  if (plan.channel === undefined) delete plan.channel;
  return { ...plan, mainline, support };
}

export function publishEnv(plan) {
  const env = { DOCS_VERSION_ID: plan.id, DOCS_VERSION_LABEL: plan.label, DOCS_VERSION_REF: plan.ref };
  if (plan.channel) env.DOCS_VERSION_CHANNEL = plan.channel;
  if (plan.root) env.DOCS_VERSION_ROOT = "1";
  return env;
}

const desc = (a, b) => b.localeCompare(a, undefined, { numeric: true });

/**
 * When the mainline moves, the previous mainline must be republished under
 * its prefix: the highest supported line other than the new mainline that
 * the store already holds, or undefined when there is none.
 */
export function previousMainline(items, newMainline, versions = realVersions) {
  const support = deriveSupportMatrix(versions);
  const manifest = parseManifestItems(items);
  return [...manifest.lines.keys()].filter((id) => id !== newMainline && id in support).sort(desc)[0];
}

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }

if (process.argv[1]?.endsWith("plan.mjs")) {
  const args = process.argv.slice(2);
  const previousOf = flag(args, "--previous-mainline");
  if (previousOf) {
    const need = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} must be set`); return v; };
    const items = await readManifestItems({ token: need("VERCEL_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
    const previous = previousMainline(items, previousOf);
    if (previous) process.stdout.write(`${previous}\n`);
  } else {
    const asEnv = args.includes("--env");
    const ref = args.find((arg) => !arg.startsWith("--"));
    if (!ref) {
      process.stderr.write("usage: plan.mjs [--env] <ref> | plan.mjs --previous-mainline <id>\n");
      process.exitCode = 1;
    } else {
      const plan = planPublish(ref);
      process.stdout.write(asEnv
        ? `${Object.entries(publishEnv(plan)).map(([key, value]) => `${key}=${value}`).join("\n")}\n`
        : `${JSON.stringify(plan, null, 2)}\n`);
    }
  }
}
```

`items.mjs`:

```js
#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { DEV_KEY, MAINLINE_KEY, SUPPORT_KEY, lineKey, parseManifestItems, tagKey } from "@coder/docs-manifest";

export function buildPublishItems({ plan, sha, engine, deployment, publishedAt, release }) {
  const base = { ref: plan.ref, sha, engine, deployment, publishedAt };
  const items = {};
  if (plan.kind === "line") items[lineKey(plan.id)] = { id: plan.id, label: plan.label, ...base };
  else if (plan.kind === "tag") items[tagKey(plan.id)] = { id: plan.id, line: plan.line, ...base, ...(release ?? {}) };
  else items[DEV_KEY] = { id: "main", ...base };
  items[SUPPORT_KEY] = plan.support;
  if (plan.root) items[MAINLINE_KEY] = plan.id;
  parseManifestItems(items); // throws ManifestParseError naming the bad field
  return items;
}

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }

if (process.argv[1]?.endsWith("items.mjs")) {
  const args = process.argv.slice(2);
  const [planFile, sha, engine, deployment, releaseFile, out] = ["--plan", "--sha", "--engine", "--deployment", "--release", "--out"].map((n) => flag(args, n));
  if (!planFile || !sha || !engine || !deployment || !out) {
    process.stderr.write("usage: items.mjs --plan plan.json --sha <sha> --engine <sha> --deployment <url> [--release release.json] --out items.json\n");
    process.exit(1);
  }
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const release = releaseFile ? JSON.parse(await readFile(releaseFile, "utf8")) : undefined;
  const items = buildPublishItems({ plan, sha, engine, deployment, publishedAt: new Date().toISOString(), release });
  await writeFile(out, `${JSON.stringify(items, null, 2)}\n`);
  process.stdout.write(`${Object.keys(items).join(", ")}\n`);
}
```

- [ ] **Step 4: Implement `upload.mjs` and `verify.mjs`**

`upload.mjs`:

```js
#!/usr/bin/env node
// Upload a laid-out version to the private archive under its immutable prefix.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";

export function archivePrefix({ id, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`sha must be a 40-hex commit: ${sha}`);
  if (!/^(\d+\.\d+(\.\d+)?|main)$/.test(id)) throw new Error(`id must be X.Y, X.Y.Z, or main: ${id}`);
  return `versions/${id}/${sha}`;
}

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }

async function uploadDir({ dir, prefix, overwrite, token, concurrency = 16 }) {
  const index = JSON.parse(await readFile(path.join(dir, "_publish.json"), "utf8"));
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((p) => p !== "_publish.json")
    .sort();
  let storeOrigin;
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      const meta = byPath.get(file);
      if (!meta) throw new Error(`${file} is not in _publish.json`);
      const body = await readFile(path.join(dir, ...file.split("/")));
      const result = await put(`${prefix}/${file}`, body, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: overwrite,
        contentType: meta.contentType,
        cacheControlMaxAge: file.includes("_next/static/") ? 31536000 : 60,
        token,
      });
      storeOrigin ??= new URL(result.url).origin;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  // The index goes last: its presence means every file above it is there.
  await put(`${prefix}/_publish.json`, JSON.stringify(index), {
    access: "private", addRandomSuffix: false, allowOverwrite: overwrite, contentType: "application/json; charset=utf-8", cacheControlMaxAge: 60, token,
  });
  return { storeOrigin, count: files.length };
}

if (process.argv[1]?.endsWith("upload.mjs")) {
  const args = process.argv.slice(2);
  const dir = flag(args, "--dir");
  const prefix = flag(args, "--prefix");
  const overwrite = args.includes("--overwrite");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!dir || !prefix || !token) {
    process.stderr.write("usage: BLOB_READ_WRITE_TOKEN=... upload.mjs --dir .archive --prefix versions/<id>/<sha> [--overwrite]\n");
    process.exit(1);
  }
  const { storeOrigin, count } = await uploadDir({ dir, prefix, overwrite, token });
  process.stdout.write(`${storeOrigin}\n`);
  process.stderr.write(`uploaded ${count} files to ${prefix}\n`);
}
```

Every normal publish writes a new prefix, so `--overwrite` is used only by a forced re-run of the same commit.

`verify.mjs`:

```js
#!/usr/bin/env node
// Read the published prefix back and prove it matches what was uploaded,
// before the manifest points at it.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { get } from "@vercel/blob";
import { normalizeBasePath, versionAssetPrefix } from "../single-version.mjs";

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }
const args = process.argv.slice(2);
const prefix = flag(args, "--prefix");
const planFile = flag(args, "--plan");
const token = process.env.BLOB_READ_WRITE_TOKEN;
if (!prefix || !planFile || !token) { process.stderr.write("usage: verify.mjs --prefix versions/<id>/<sha> --plan plan.json\n"); process.exit(1); }
const plan = JSON.parse(await readFile(planFile, "utf8"));
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const version = { id: plan.id, label: plan.label, ref: plan.ref, latest: plan.root };
const assetPrefix = (versionAssetPrefix(version, basePath) ?? "").replace(/^\//, "");
const pagePrefix = (plan.root ? basePath : `${basePath}/@${plan.id}`).replace(/^\//, "");
const join = (...parts) => parts.filter(Boolean).join("/");

async function read(key) {
  const result = await get(`${prefix}/${key}`, { access: "private", useCache: false, token });
  if (!result || !result.stream) return null;
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

let failures = 0;
const indexBytes = await read("_publish.json");
if (!indexBytes) { console.error("FAIL _publish.json is missing; the upload did not complete"); process.exit(1); }
const index = JSON.parse(indexBytes.toString("utf8"));
const expected = new Map(index.files.map((f) => [f.path, f.sha256]));
for (const key of [join(pagePrefix, "index.html"), join(assetPrefix, "api/search")]) {
  const want = expected.get(key);
  const bytes = await read(key);
  const got = bytes ? createHash("sha256").update(bytes).digest("hex") : null;
  const ok = want !== undefined && got === want;
  console.log(`${ok ? "ok  " : "FAIL"} ${key}${ok ? "" : ` (indexed ${want ?? "no"}, read ${got ?? "nothing"})`}`);
  if (!ok) failures++;
}
if (failures > 0) { console.error(`${failures} check(s) failed; the manifest must not point at ${prefix}`); process.exit(1); }
```

- [ ] **Step 5: Implement `mirror.mjs` and `cleanup.mjs`**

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
  const items = await readManifestItems({ token: need("DOCS_VERSIONS_WRITE_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
  const { body, document } = mirrorVersions({ items, now: new Date() });
  const result = await put("versions.json", body, {
    access: "public", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/json; charset=utf-8", cacheControlMaxAge: 60, token: need("BLOB_READ_WRITE_TOKEN_MIRROR"),
  });
  console.log(`mirrored ${document.lines.length} lines and ${document.tags.length} tags to ${result.url}`);
}
```

`cleanup.mjs`:

```js
#!/usr/bin/env node
// Delete archive prefixes the manifest no longer references, after a grace
// period. Tag prefixes are never deleted here, whatever the manifest says.
import { del, list } from "@vercel/blob";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";

const TAG_PREFIX = /^versions\/\d+\.\d+\.\d+\//;

export function referencedPrefixes(items) {
  const manifest = parseManifestItems(items);
  const all = [...manifest.lines.values(), ...manifest.tags.values(), ...(manifest.dev ? [manifest.dev] : [])];
  return new Set(all.map((item) => new URL(item.deployment).pathname.replace(/^\/+/, "")));
}

/** @param {{ prefixes: { prefix: string; uploadedAt: Date }[]; referenced: Set<string>; now: Date; graceMs: number }} input */
export function planCleanup({ prefixes, referenced, now, graceMs }) {
  return prefixes
    .filter(({ prefix }) => !referenced.has(prefix) && !TAG_PREFIX.test(prefix))
    .filter(({ uploadedAt }) => now.getTime() - uploadedAt.getTime() >= graceMs)
    .map(({ prefix }) => prefix);
}

async function* foldedFolders(prefix, token) {
  let cursor;
  do {
    const page = await list({ prefix, mode: "folded", limit: 1000, cursor, token });
    for (const folder of page.folders ?? []) yield folder;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

async function listPrefixes(token) {
  // versions/<id>/<sha>/... : fold twice to enumerate prefixes, then read the
  // upload time from each prefix's _publish.json object.
  const prefixes = [];
  for await (const idFolder of foldedFolders("versions/", token)) {
    for await (const shaFolder of foldedFolders(idFolder, token)) {
      const page = await list({ prefix: `${shaFolder}_publish.json`, limit: 1, token });
      const indexBlob = page.blobs[0];
      prefixes.push({ prefix: shaFolder.replace(/\/$/, ""), uploadedAt: indexBlob ? new Date(indexBlob.uploadedAt) : new Date(0) });
    }
  }
  return prefixes;
}

if (process.argv[1]?.endsWith("cleanup.mjs")) {
  const need = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} must be set`); return v; };
  const dryRun = process.argv.includes("--dry-run");
  const token = need("BLOB_READ_WRITE_TOKEN");
  const items = await readManifestItems({ token: need("DOCS_VERSIONS_WRITE_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
  const referenced = referencedPrefixes(items);
  const prefixes = await listPrefixes(token);
  const doomed = planCleanup({ prefixes, referenced, now: new Date(), graceMs: 7 * 24 * 60 * 60 * 1000 });
  for (const prefix of doomed) {
    const urls = [];
    let cursor;
    do {
      const page = await list({ prefix: `${prefix}/`, limit: 1000, cursor, token });
      urls.push(...page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    console.log(`${dryRun ? "would delete" : "deleting"} ${prefix} (${urls.length} objects)`);
    if (!dryRun && urls.length > 0) await del(urls, { token });
  }
  if (doomed.length === 0) console.log("nothing to clean up");
}
```

Add the package scripts (`node --import tsx scripts/publish/<name>.mjs` for `publish:plan`, `publish:items`, `publish:upload`, `publish:verify`, `publish:mirror`, `publish:cleanup`) and `"test:publish": "node --import tsx --test \"scripts/publish/*.test.mjs\""`, chained into `test`.

- [ ] **Step 6: Run and commit**

Run: `pnpm install && pnpm --filter @coder/docs-manifest build && cd apps/docs && pnpm run test:publish && pnpm run lint && pnpm run typecheck && pnpm run publish:plan -- release/2.36`
Expected: 13 tests pass; the CLI prints the plan.

```bash
git add pnpm-lock.yaml apps/docs/package.json apps/docs/scripts/publish
git commit -m "feat(docs-site): publisher helpers for planning, upload, verification, items, mirror, and cleanup

Assisted-by: AI"
```

---

### Task 7: The publisher workflow

**Files:**
- Create: `.github/workflows/publish-version.yml`

**Interfaces:**
- Consumes: Tasks 1–6; the `docs-publish` GitHub Environment with secrets `BLOB_READ_WRITE_TOKEN` (archive store), `BLOB_READ_WRITE_TOKEN_MIRROR` (public mirror store), `DOCS_VERSIONS_WRITE_TOKEN` (team-scoped REST token for Global Config), optional `DOCS_ENGINE_READ_TOKEN`; repository variables `DOCS_VERSIONS_GLOBAL_CONFIG_ID`, `VERCEL_TEAM_ID`, `DOCS_BASE_PATH`.
- Produces: a reusable workflow with inputs `ref`, `content_repository` (default `coder/coder`), `runner` (default `depot-ubuntu-22.04-4`), `force` (boolean), and outputs `deployment`, `sha`, `skipped`.

- [ ] **Step 1: Write the workflow**

```yaml
# Publish one coder/coder ref (main, release/X.Y, or vX.Y.Z) into the private
# Blob archive under versions/<id>/<sha>/ and point the manifest at it.
#
# Order matters: resolve → (tag already published? stop) → build → lay out →
# upload → read back → one manifest write → mirror and cleanup. Nothing a
# reader can reach changes until the manifest write, and that write never
# happens for a prefix that failed read-back.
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
    permissions:
      contents: read
      actions: write
    outputs:
      deployment: ${{ steps.deployment.outputs.url }}
      sha: ${{ steps.resolve.outputs.sha }}
      skipped: ${{ steps.existing.outputs.skipped }}
    env:
      DOCS_BASE_PATH: ${{ vars.DOCS_BASE_PATH }}
      VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
      DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
    steps:
      - name: Validate inputs
        shell: bash
        env:
          REF: ${{ inputs.ref }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
        run: |
          set -euo pipefail
          [[ "$REF" == main || "$REF" =~ ^release/[0-9]+\.[0-9]+$ || "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "ref must be main, release/X.Y, or vX.Y.Z" >&2; exit 1; }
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
        run: pnpm turbo run build --filter='./packages/*'

      - name: Plan the publish
        id: plan
        working-directory: engine/apps/docs
        env:
          REF: ${{ inputs.ref }}
        run: |
          set -euo pipefail
          pnpm run --silent publish:plan -- "$REF" > "$RUNNER_TEMP/plan.json"
          pnpm run --silent publish:plan -- --env "$REF" >> "$GITHUB_ENV"
          node -e 'const p=require(process.argv[1]); for (const k of ["kind","id"]) console.log(`${k}=${p[k]}`)' "$RUNNER_TEMP/plan.json" >> "$GITHUB_OUTPUT"
          cat "$RUNNER_TEMP/plan.json"

      - name: Stop if this tag is already published
        id: existing
        if: steps.plan.outputs.kind == 'tag' && !inputs.force
        working-directory: engine
        env:
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          TAG_ID: ${{ steps.plan.outputs.id }}
        run: |
          set -euo pipefail
          key="tag_${TAG_ID//./-}"
          if pnpm --filter @coder/docs-manifest --silent manifest show | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.exit(Object.hasOwn(j.items,process.argv[1])?0:1)})' "$key"; then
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

      - name: Build and lay out the version
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine
        env:
          DOCS_ROOT: ${{ github.workspace }}/content/docs
          DOCS_SOURCE_REPO: https://github.com/${{ inputs.content_repository }}
          DOCS_ENGINE_SHA: ${{ github.workflow_sha }}
        run: |
          set -euo pipefail
          pnpm turbo run build --filter=@coder/docs-site
          pnpm --filter @coder/docs-site archive:layout

      - name: Upload to the archive
        if: steps.existing.outputs.skipped != 'true'
        id: deployment
        working-directory: engine/apps/docs
        env:
          BLOB_READ_WRITE_TOKEN: ${{ secrets.BLOB_READ_WRITE_TOKEN }}
          ID: ${{ steps.plan.outputs.id }}
          SHA: ${{ steps.resolve.outputs.sha }}
          FORCE: ${{ inputs.force }}
        run: |
          set -euo pipefail
          prefix="versions/$ID/$SHA"
          overwrite=(); [[ "$FORCE" == "true" ]] && overwrite=(--overwrite)
          origin=$(pnpm run --silent publish:upload -- --dir .archive --prefix "$prefix" "${overwrite[@]}")
          echo "prefix=$prefix" >> "$GITHUB_OUTPUT"
          echo "url=$origin/$prefix" >> "$GITHUB_OUTPUT"

      - name: Read the upload back
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine/apps/docs
        env:
          BLOB_READ_WRITE_TOKEN: ${{ secrets.BLOB_READ_WRITE_TOKEN }}
          PREFIX: ${{ steps.deployment.outputs.prefix }}
        run: pnpm run --silent publish:verify -- --prefix "$PREFIX" --plan "$RUNNER_TEMP/plan.json"

      - name: Look up the GitHub release for a tag
        if: steps.existing.outputs.skipped != 'true' && steps.plan.outputs.kind == 'tag'
        env:
          GH_TOKEN: ${{ github.token }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
          REF: ${{ inputs.ref }}
        run: |
          set -euo pipefail
          if gh api "repos/$CONTENT_REPOSITORY/releases/tags/$REF" --jq '{releasedAt: .published_at, releaseUrl: .html_url}' > "$RUNNER_TEMP/release.json" 2>/dev/null; then
            echo "release metadata recorded"
          else
            rm -f "$RUNNER_TEMP/release.json"; echo "no GitHub release for $REF"
          fi

      - name: Write the manifest (one request)
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine
        env:
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          URL: ${{ steps.deployment.outputs.url }}
          SHA: ${{ steps.resolve.outputs.sha }}
          ENGINE: ${{ github.workflow_sha }}
        run: |
          set -euo pipefail
          release=(); [[ -f "$RUNNER_TEMP/release.json" ]] && release=(--release "$RUNNER_TEMP/release.json")
          pnpm --filter @coder/docs-site --silent publish:items -- --plan "$RUNNER_TEMP/plan.json" --sha "$SHA" --engine "$ENGINE" --deployment "$URL" "${release[@]}" --out "$RUNNER_TEMP/items.json"
          pnpm --filter @coder/docs-manifest --silent manifest write --file "$RUNNER_TEMP/items.json"

      - name: Refresh the public mirror and prune unreferenced prefixes
        if: steps.existing.outputs.skipped != 'true'
        working-directory: engine/apps/docs
        env:
          DOCS_VERSIONS_WRITE_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          BLOB_READ_WRITE_TOKEN: ${{ secrets.BLOB_READ_WRITE_TOKEN }}
          BLOB_READ_WRITE_TOKEN_MIRROR: ${{ secrets.BLOB_READ_WRITE_TOKEN_MIRROR }}
        run: |
          set -euo pipefail
          pnpm run --silent publish:mirror
          pnpm run --silent publish:cleanup

      - name: Republish the previous mainline line under its prefix
        if: steps.existing.outputs.skipped != 'true' && steps.plan.outputs.kind == 'line' && env.DOCS_VERSION_ROOT == '1'
        working-directory: engine/apps/docs
        env:
          GH_TOKEN: ${{ github.token }}
          NEW_MAINLINE: ${{ steps.plan.outputs.id }}
          VERCEL_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
        run: |
          set -euo pipefail
          previous=$(pnpm run --silent publish:plan -- --previous-mainline "$NEW_MAINLINE")
          if [[ -n "$previous" ]]; then
            echo "mainline moved to $NEW_MAINLINE; republishing release/$previous under its prefix"
            gh workflow run publish-version.yml -R "$GITHUB_REPOSITORY" -f ref="release/$previous"
          fi
```

- [ ] **Step 2: Validate and commit**

Run `pnpm exec biome check .github/workflows/publish-version.yml` for syntax and read the file once against the step order in its header.

```bash
git add .github/workflows/publish-version.yml
git commit -m "ci: publisher workflow that builds one version, uploads, reads back, then writes the manifest

Assisted-by: AI"
```

---

### Task 8: Republish matrix, backfill, the coder/coder trigger, and the reconciler

**Files:**
- Create: `.github/workflows/republish-lines.yml`, `.github/workflows/backfill-versions.yml`, `.github/workflows/reconcile-versions.yml`, `docs/superpowers/upstream/coder-coder-docs-publish.yml` (later split into `-branches.yml` and `-tags.yml`), `apps/docs/scripts/publish/reconcile.mjs`
- Modify: `apps/docs/package.json` (script `publish:reconcile`)
- Test: `apps/docs/scripts/publish/reconcile.test.mjs`

**Interfaces:**
- Consumes: `publish-version.yml` via `workflow_call` with `secrets: inherit`; `readManifestItems`, `parseManifestItems` from `@coder/docs-manifest`.
- Produces: `parseLsRemote(text): { heads: Record<string, string>; tags: Record<string, string> }` (annotated tags dereferenced through `^{}`, pre-release tags dropped); `classifyDrift({ refs, manifest, floor, engine }): DriftReport` with `DriftReport = { publish: string[]; movedTags: { ref; manifestSha; githubSha }[]; orphans: string[]; engineDrift: { id; engine }[] }`; CLI `reconcile.mjs --ls-remote refs.txt [--engine <sha>] [--floor 2.9]` printing the report and writing `publish` (JSON array) and `clean` (`true`/`false`) to `$GITHUB_OUTPUT` when set.

Rules for `classifyDrift`:

- A `release/X.Y` head at or above the floor whose manifest line is missing or has a different `sha`: publish `release/X.Y`.
- `main` whose `dev_main` is missing or differs: publish `main`.
- A `vX.Y.Z` tag at or above the floor with no manifest entry: publish it.
- A tag whose manifest `sha` differs from GitHub: `movedTags` (never `publish`).
- A manifest line, tag, or dev whose ref is absent from GitHub: `orphans`.
- A line or dev item whose `engine` differs from the current engine: `engineDrift` (tags never).

- [ ] **Step 1: Write the failing tests**

`apps/docs/scripts/publish/reconcile.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyDrift, parseLsRemote } from "./reconcile.mjs";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40), E1 = "1".repeat(40), E2 = "2".repeat(40);
const store = "https://abc123.private.blob.vercel-storage.com";
const item = (id, sha, extra = {}) => ({ id, label: `v${id}`, ref: `release/${id}`, sha, engine: E1, deployment: `${store}/versions/${id}/${sha}`, publishedAt: "2026-09-05T00:00:00Z", ...extra });

test("parseLsRemote splits heads and tags, dereferencing annotated tags", () => {
  const refs = parseLsRemote([
    `${A}\trefs/heads/main`, `${B}\trefs/heads/release/2.36`, `${C}\trefs/tags/v2.36.4`, `${A}\trefs/tags/v2.36.4^{}`, `${B}\trefs/tags/v2.37.0-rc.1`,
  ].join("\n"));
  assert.deepEqual(refs, { heads: { main: A, "release/2.36": B }, tags: { "v2.36.4": A } });
});

test("behind lines, missing refs, moved tags, orphans, and engine drift are classified", () => {
  const manifest = {
    ["line_2-36"]: item("2.36", A),
    ["line_2-35"]: item("2.35", A, { engine: E2 }),
    ["line_2-30"]: item("2.30", A),
    ["tag_2-36-4"]: { id: "2.36.4", line: "2.36", ref: "v2.36.4", sha: A, engine: E2, deployment: `${store}/versions/2.36.4/${A}`, publishedAt: "2026-09-05T00:00:00Z" },
    dev_main: { id: "main", ref: "main", sha: A, engine: E1, deployment: `${store}/versions/main/${A}`, publishedAt: "2026-09-05T00:00:00Z" },
    mainline: "2.36",
    support: { "2.36": "mainline" },
  };
  const refs = {
    heads: { main: B, "release/2.36": A, "release/2.35": A, "release/2.37": B, "release/2.8": A },
    tags: { "v2.36.4": B, "v2.36.3": C, "v2.8.0": A },
  };
  const report = classifyDrift({ refs, manifest, floor: "2.9", engine: E1 });
  assert.deepEqual(report.publish.sort(), ["main", "release/2.37", "v2.36.3"]);
  assert.deepEqual(report.movedTags, [{ ref: "v2.36.4", manifestSha: A, githubSha: B }]);
  assert.deepEqual(report.orphans, ["release/2.30"]);
  assert.deepEqual(report.engineDrift, [{ id: "2.35", engine: E2 }]);
});

test("a clean archive produces an empty report", () => {
  const manifest = { ["line_2-36"]: item("2.36", A), dev_main: { id: "main", ref: "main", sha: A, engine: E1, deployment: `${store}/versions/main/${A}`, publishedAt: "2026-09-05T00:00:00Z" }, mainline: "2.36" };
  const report = classifyDrift({ refs: { heads: { main: A, "release/2.36": A }, tags: {} }, manifest, floor: "2.9", engine: E1 });
  assert.deepEqual(report, { publish: [], movedTags: [], orphans: [], engineDrift: [] });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --import tsx --test scripts/publish/reconcile.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `reconcile.mjs`**

```js
#!/usr/bin/env node
// Compare GitHub's refs with the manifest and say what to do about each gap.
import { appendFile, readFile } from "node:fs/promises";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";

export function parseLsRemote(text) {
  const heads = {};
  const tags = {};
  const peeled = {};
  for (const line of text.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
    if (ref.startsWith("refs/heads/")) heads[ref.slice("refs/heads/".length)] = sha;
    else if (ref.startsWith("refs/tags/")) {
      const name = ref.slice("refs/tags/".length);
      if (name.endsWith("^{}")) peeled[name.slice(0, -3)] = sha;
      else if (/^v\d+\.\d+\.\d+$/.test(name)) tags[name] = sha;
    }
  }
  for (const [name, sha] of Object.entries(peeled)) if (name in tags) tags[name] = sha;
  return { heads, tags };
}

const atOrAbove = (id, floor) => {
  const [a, b] = id.split(".").map(Number);
  const [fa, fb] = floor.split(".").map(Number);
  return a > fa || (a === fa && b >= fb);
};

export function classifyDrift({ refs, manifest: items, floor, engine }) {
  const manifest = parseManifestItems(items);
  const publish = new Set();
  const movedTags = [];
  const orphans = [];
  const engineDrift = [];

  for (const [name, sha] of Object.entries(refs.heads)) {
    const line = name.match(/^release\/(\d+\.\d+)$/)?.[1];
    if (line && atOrAbove(line, floor) && manifest.lines.get(line)?.sha !== sha) publish.add(name);
  }
  if (refs.heads.main && manifest.dev?.sha !== refs.heads.main) publish.add("main");
  for (const [name, sha] of Object.entries(refs.tags)) {
    const id = name.slice(1);
    if (!atOrAbove(id, floor)) continue;
    const item = manifest.tags.get(id);
    if (!item) publish.add(name);
    else if (item.sha !== sha) movedTags.push({ ref: name, manifestSha: item.sha, githubSha: sha });
  }
  for (const line of manifest.lines.values()) if (!(`release/${line.id}` in refs.heads)) orphans.push(`release/${line.id}`);
  for (const tag of manifest.tags.values()) if (!(`v${tag.id}` in refs.tags)) orphans.push(`v${tag.id}`);
  if (manifest.dev && !("main" in refs.heads)) orphans.push("main");
  if (engine) {
    for (const line of manifest.lines.values()) if (line.engine && line.engine !== engine) engineDrift.push({ id: line.id, engine: line.engine });
    if (manifest.dev?.engine && manifest.dev.engine !== engine) engineDrift.push({ id: "main", engine: manifest.dev.engine });
  }
  return { publish: [...publish], movedTags, orphans, engineDrift };
}

function flag(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; }

if (process.argv[1]?.endsWith("reconcile.mjs")) {
  const args = process.argv.slice(2);
  const need = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} must be set`); return v; };
  const refs = parseLsRemote(await readFile(flag(args, "--ls-remote"), "utf8"));
  const items = await readManifestItems({ token: need("DOCS_VERSIONS_WRITE_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
  const report = classifyDrift({ refs, manifest: items, floor: flag(args, "--floor") ?? "2.9", engine: flag(args, "--engine") });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    const clean = report.publish.length + report.movedTags.length + report.orphans.length === 0;
    await appendFile(process.env.GITHUB_OUTPUT, `publish=${JSON.stringify(report.publish)}\nclean=${clean}\n`);
  }
}
```

Add the script `"publish:reconcile": "node --import tsx scripts/publish/reconcile.mjs"`.

- [ ] **Step 4: The reconciler workflow**

`.github/workflows/reconcile-versions.yml`:

```yaml
# Hourly: compare coder/coder's refs with the manifest. Behind lines and
# missing refs are dispatched for publishing; a moved tag or an orphan is
# reported in one tracking issue and never rebuilt here.
name: reconcile-versions

on:
  schedule:
    - cron: "17 * * * *"
  workflow_dispatch:
    inputs:
      dispatch:
        description: Dispatch publishes for drift
        type: boolean
        default: true

permissions:
  contents: read

jobs:
  reconcile:
    runs-on: ubuntu-latest
    environment: docs-publish
    permissions:
      contents: read
      actions: write
      issues: write
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          persist-credentials: false
      - uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: 22
      - name: Install and build the packages
        run: pnpm install --frozen-lockfile && pnpm turbo run build --filter='./packages/*'
      - name: Compare GitHub with the manifest
        id: drift
        working-directory: apps/docs
        env:
          DOCS_VERSIONS_WRITE_TOKEN: ${{ secrets.DOCS_VERSIONS_WRITE_TOKEN }}
          VERCEL_TEAM_ID: ${{ vars.VERCEL_TEAM_ID }}
          DOCS_VERSIONS_GLOBAL_CONFIG_ID: ${{ vars.DOCS_VERSIONS_GLOBAL_CONFIG_ID }}
          ENGINE: ${{ github.sha }}
        run: |
          set -euo pipefail
          git ls-remote --heads --tags https://github.com/coder/coder.git > "$RUNNER_TEMP/refs.txt"
          pnpm run --silent publish:reconcile -- --ls-remote "$RUNNER_TEMP/refs.txt" --engine "$ENGINE" | tee "$RUNNER_TEMP/report.json"
      - name: Dispatch publishes for drift
        if: inputs.dispatch != false
        env:
          GH_TOKEN: ${{ github.token }}
          PUBLISH: ${{ steps.drift.outputs.publish }}
        run: |
          set -euo pipefail
          for ref in $(node -e 'for (const r of JSON.parse(process.argv[1])) console.log(r)' "$PUBLISH"); do
            echo "dispatching publish for $ref"
            gh workflow run publish-version.yml -R "$GITHUB_REPOSITORY" -f ref="$ref"
          done
      - name: Keep the tracking issue in step
        env:
          GH_TOKEN: ${{ github.token }}
          CLEAN: ${{ steps.drift.outputs.clean }}
        run: |
          set -euo pipefail
          title="Docs archive drift"
          existing=$(gh issue list -R "$GITHUB_REPOSITORY" --state open --search "\"$title\" in:title" --json number --jq '.[0].number // empty')
          if [[ "$CLEAN" == "true" ]]; then
            if [[ -n "$existing" ]]; then gh issue close -R "$GITHUB_REPOSITORY" "$existing" --comment "The archive matches GitHub again."; fi
            exit 0
          fi
          body=$(printf 'The hourly reconciler found drift between coder/coder and the docs manifest.\n\n```json\n%s\n```\n\nRefs under `publish` were dispatched automatically. Moved tags and orphans need a human.' "$(cat "$RUNNER_TEMP/report.json")")
          if [[ -n "$existing" ]]; then gh issue edit -R "$GITHUB_REPOSITORY" "$existing" --body "$body"; else gh issue create -R "$GITHUB_REPOSITORY" --title "$title" --body "$body"; fi
```

- [ ] **Step 5: Republish matrix, backfill, and the trigger**

`.github/workflows/republish-lines.yml`:

```yaml
# After a docs-engine change (theme, components, engine packages): rebuild
# every release line and main from the store. Frozen tags are excluded unless
# `tags` is set, the emergency path for a defect in shared client code.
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
        with:
          persist-credentials: false
      - uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: 22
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
            let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); const out=[];
            for (const [key, value] of Object.entries(j.items)) {
              if (key.startsWith("line_")) out.push(`release/${value.id}`);
              else if (key==="dev_main") out.push("main");
              else if (process.env.WITH_TAGS==="true" && key.startsWith("tag_")) out.push(`v${value.id}`);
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

`.github/workflows/backfill-versions.yml`:

```yaml
# First population of the archive: main, then every release line from the
# floor, then every release tag from the floor, newest first so the current
# lines are live first. Tags are idempotent, so a rerun only fills gaps.
# GitHub caps a matrix at 256 jobs; run the tags in two chunks.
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
      tag_chunk:
        description: Which half of the tags (0 or 1) when tags is set
        type: string
        default: "0"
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
          CHUNK: ${{ inputs.tag_chunk }}
          FLOOR: ${{ inputs.floor }}
        run: |
          set -euo pipefail
          [[ "$FLOOR" =~ ^[0-9]+\.[0-9]+$ ]] || { echo "floor must be X.Y" >&2; exit 1; }
          [[ "$CHUNK" == 0 || "$CHUNK" == 1 ]] || { echo "tag_chunk must be 0 or 1" >&2; exit 1; }
          git ls-remote --heads --tags "https://github.com/$REPO.git" > refs.txt
          node -e '
            const fs=require("fs"); const floor=process.env.FLOOR.split(".").map(Number);
            const ge=(a)=>a[0]>floor[0]||(a[0]===floor[0]&&a[1]>=floor[1]);
            const lines=[], tags=new Set();
            for (const l of fs.readFileSync("refs.txt","utf8").split("\n")) {
              const m=l.match(/\trefs\/heads\/release\/(\d+)\.(\d+)$/); if (m && ge([+m[1],+m[2]])) lines.push(`release/${m[1]}.${m[2]}`);
              const t=l.match(/\trefs\/tags\/v(\d+)\.(\d+)\.(\d+)(\^\{\})?$/); if (t && ge([+t[1],+t[2]])) tags.add(`v${t[1]}.${t[2]}.${t[3]}`);
            }
            const desc=(a,b)=>b.localeCompare(a,undefined,{numeric:true});
            const out=[]; if (process.env.LINES==="true") out.push("main", ...lines.sort(desc));
            if (process.env.TAGS==="true") out.push(...[...tags].sort(desc).filter((_,i)=>i%2===Number(process.env.CHUNK)));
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

`docs/superpowers/upstream/coder-coder-docs-publish.yml` (to be opened as a pull request in coder/coder as `.github/workflows/docs-publish.yml`):
Final fix wave note: this single template was replaced by `coder-coder-docs-publish-branches.yml` and `coder-coder-docs-publish-tags.yml`, because a `paths` filter in the same `push:` block also gates tag pushes.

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

`paths` applies only to branch pushes, so a tag push runs regardless of which files changed, which is the intended rule.
`DOCS_ENGINE_PUBLISH_TOKEN` is a fine-grained token on coder/docs-engine with Actions: write only.

- [ ] **Step 6: Run and commit**

Run: `cd apps/docs && pnpm run test:publish && pnpm run lint && cd ../.. && pnpm exec biome check .github/workflows`

```bash
git add .github/workflows/republish-lines.yml .github/workflows/backfill-versions.yml .github/workflows/reconcile-versions.yml docs/superpowers/upstream/coder-coder-docs-publish-branches.yml docs/superpowers/upstream/coder-coder-docs-publish-tags.yml apps/docs/scripts/publish/reconcile.mjs apps/docs/scripts/publish/reconcile.test.mjs apps/docs/package.json
git commit -m "ci: republish matrix, backfill, coder/coder trigger, and the hourly reconciler

Assisted-by: AI"
```

---

### Task 9: Runbook, architecture notes, and spec alignment

**Files:**
- Modify: `apps/docs/README.md`, `apps/router/README.md`, `ARCHITECTURE.md`; `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` only if a task changed a detail the spec states

- [ ] **Step 1: Runbook in `apps/docs/README.md`**

Add "Single-version builds and the publisher" with: the environment table from Task 1 and a local example; the publisher's order of operations and why the manifest write is last; **Blob stores**: create `docs-versions-archive` (private) and `docs-versions-mirror` (public) in the team, connect the archive store to `coder-docs-router` for all environments (the SDK authenticates with OIDC, so the router needs no token), copy each store's read-write token; **GitHub environment `docs-publish`** restricted to `main` with secrets `BLOB_READ_WRITE_TOKEN`, `BLOB_READ_WRITE_TOKEN_MIRROR`, `DOCS_VERSIONS_WRITE_TOKEN` and variables `VERCEL_TEAM_ID`, `DOCS_VERSIONS_GLOBAL_CONFIG_ID`, `DOCS_BASE_PATH=/beta-docs`; **first publish**: `gh workflow run publish-version.yml -f ref=main`, then check the router at `/beta-docs/@main/` through its bypass secret; then `release/2.37` (root), the supported lines, `backfill-versions` with `lines: true`, then `tags: true` with `tag_chunk` 0 and 1; **reconciler**: what it dispatches and what it only reports; **cleanup**: the seven-day rule and that tag prefixes are never deleted by the pipeline; **cutover checklist** (proxy target change on coder.com, rollback is pointing it back).
One sentence per line.

- [ ] **Step 2: Router README and ARCHITECTURE.md**

`apps/router/README.md`: Task 5 added the archive section; add the environment note that the connected store supplies `BLOB_STORE_ID` and OIDC, and that `ARCHIVE_PROTECTION_BYPASS_SECRET` is only used for items that still point at Vercel deployments (the seeded stitched site) and can be removed after cutover.
`ARCHITECTURE.md`, "Public docs site": a paragraph on single-version mode, the archive store, the publisher order of operations, and the reconciler.

- [ ] **Step 3: Verify and commit**

Run: `pnpm lint && git grep -n -E "DOCS-[0-9]+" -- apps/docs/README.md apps/router/README.md ARCHITECTURE.md .github/workflows apps/docs/scripts docs/superpowers/upstream docs/superpowers/plans/2026-09-04-per-version-s2-publisher.md`
Expected: lint clean; the grep prints nothing.

```bash
git add apps/docs/README.md apps/router/README.md ARCHITECTURE.md
git commit -m "docs: publisher runbook with the Blob archive, reconciler, and cutover checklist

Assisted-by: AI"
```

---

## Self-review

**Spec coverage.**
Section 3 build mode: single version from a tree through `DOCS_ROOT`, root variant, one `next build`, own search index, `assetPrefix`, base-path layout (Tasks 1–3).
Archive store: private Blob, immutable prefixes, tags written once, cleanup after seven days with tags exempt (Tasks 6 and 7; Decision 1).
Router duties for the archive: mapping, OIDC read, streaming, headers (Task 5).
Publisher steps 1–8: resolve, tag idempotence, build and lay out, upload with index, read-back verification, one PATCH with `deployment`, `sha`, `engine`, `support`, `mainline`, mirror, cleanup, previous-mainline republish (Task 7).
Concurrency one publish per ref (Task 7).
Triggers with the `docs/.style/` exclusion and the `vX.Y.Z` pattern (Task 8 upstream file).
Republish matrix, backfill in chunks, reconciliation with every drift category and the tracking issue, engine drift informational, moved tags never rebuilt (Task 8).
`deployment` path prefixes and `engine` on items (Task 4).
Not covered by design: the picker and the `advisories` banner (S3), and the cutover itself.

**Placeholder scan.** Every code step carries its code.
Three places tell the implementer to confirm a library's exact field names against its installed type declarations before relying on them (`get()` result shape, `list()` folded-mode fields, the `DocsShell` prop name); each names the file to read and the behaviour that must hold.

**Type consistency.** `singleVersionFromEnv`, `normalizeBasePath`, `versionAssetPrefix` are used identically in Tasks 1–6; `PublishPlan` fields (`kind`, `id`, `label`, `ref`, `line`, `root`, `mainline`, `support`, `channel`) match between `plan.mjs`, `items.mjs`, `verify.mjs`, and the workflow; `archivePrefix` is the only place that spells `versions/<id>/<sha>`; `RouteTarget`, `objectPath`, and `deployment` semantics agree between `packages/docs-manifest` (Task 4) and `apps/router/lib/archive.ts` (Task 5); `_publish.json`'s shape (`version`, `engine`, `files[].path/sha256/bytes/contentType`) is produced by Task 3 and consumed by Tasks 6 and 7.
