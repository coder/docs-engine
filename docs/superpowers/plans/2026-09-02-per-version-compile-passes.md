# Per-Version Compile Passes (Sub-project 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `apps/docs`' `pnpm build` compile one version at a time and stitch the passes into the same `out/` the monolithic export produces, so a production deploy fits an 8 GB machine.

**Architecture:** A new orchestrator script runs `next build` once per version with every other version's `content/<id>` and the shared `public/` moved aside, stages each pass's `out/`, then overlays the stages latest-last and copies `public/` once. The version switcher keeps resolving same-page targets because the sync now writes a cross-version slug manifest that `lib/sources.ts` reads instead of asking compiled collections.

**Tech Stack:** Node ≥22 (ESM `.mjs` scripts run through `tsx` where they import `.ts`), pnpm 10.33.2 workspace + Turborepo, Next 16.3.4 (Turbopack, `output: "export"`, `trailingSlash: true`), fumadocs-mdx collections, `node:test` + `node:assert/strict`, Biome.

**Spec:** `docs/superpowers/specs/2026-09-02-per-version-compile-passes-design.md` (derived from Linear DOCS-845, which holds the spike data).

## Global Constraints

- Each pass compiles exactly one version's content; the other collection slots must compile empty (their `content/<id>` absent) and `public/` must be absent during a pass.
- Stitch order is `latestLastSyncOrder(versions)` from `apps/docs/scripts/sync-helpers.mjs` (latest last); `public/` is copied into `out/` exactly once, after the union.
- `turbo.json`, `apps/docs/vercel.json`, and `apps/docs/next.config.mjs` do not change.
- Tests use `node:test` and `node:assert/strict`. App unit tests live in `apps/docs/scripts/*.test.mjs` (run by `pnpm test`); the e2e lives in `apps/docs/scripts/*.e2e.mjs` (run by `pnpm test:e2e`, never by the default glob). `@coder/docs-build` tests are `src/**/*.test.ts` run through `tsx`.
- Every `.mjs` helper carries a JSDoc block in the style of `apps/docs/scripts/sync-helpers.mjs`; double quotes; Biome must pass (`pnpm --filter @coder/docs-site lint`).
- Generated paths are gitignored, never committed: `apps/docs/.generated/` and `apps/docs/.stage/` join the existing `/content/`, `/public/`, `/.cache/`, `/.source/`, `/.next/`, `/out/`.
- Markdown you write (README, PR body) is one sentence per line with padded tables.
- Every commit message ends with the single trailer line `Assisted-by: AI`. Never add any `Co-Authored-By` line or name a model or vendor. The PR body ends with a `---` rule followed by `🤖 Built with AI assistance.`
- Work in the worktree `.worktrees/docs-845-scoped-compile` on branch `vigilante/docs-845-scoped-compile-union-stitch`; never on `main`. Run `pnpm install --frozen-lockfile` there before the first task.
- The apps consume `@coder/docs-build` through its `dist/`: after editing that package run `pnpm --filter @coder/docs-build build` before any app script or test that depends on the change.

---

### Task 1: `syncDocSource` reports the routes it wrote

**Files:**
- Modify: `packages/docs-build/src/sync.ts` (the `SyncResult` interface near line 132, the `pageWrites` declaration, the `pageWrites.push({ outRel, out })` call near line 490, the page write loop, and the final `return`)
- Test: `packages/docs-build/src/sync.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `SyncResult.pages: string[]` — the route of every page written, relative to `baseUrl`, `""` for the root page and otherwise slash-joined segments without a leading slash (`"admin/users"`). Order is write order; Task 2 sorts and deduplicates.

- [ ] **Step 1: Write the failing test**

Append to `packages/docs-build/src/sync.test.ts` (the file already imports `assert`, `test`, `syncDocSource`, and defines `source()`, `contentDir`, `publicDir`):

```ts
// DOCS-845: the per-version build compiles one version at a time, so the
// switcher learns which pages the OTHER versions hold from the sync, not from
// their (empty) compiled collections. The routes must be the ones links were
// rewritten to, so the two can never disagree.
test("lists the route of every written page for cross-version slug lookups", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual([...result.pages].sort(), ["", "admin", "admin/users"]);
  assert.equal(result.pages.length, result.pagesWritten);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd packages/docs-build && node --import tsx --test src/sync.test.ts`
Expected: the new test FAILS with a `TypeError` (spreading `undefined`) because `result.pages` does not exist; every other test still passes.

- [ ] **Step 3: Add `pages` to the result**

In `packages/docs-build/src/sync.ts`:

1. In the `SyncResult` interface, add after `imagesCopied`:

```ts
  /**
   * Route of every page written, relative to `baseUrl`: `""` for the root
   * page, otherwise slash-joined segments with no leading slash
   * (`"admin/users"`). These are the routes inter-doc links were rewritten
   * to, so a consumer answering "does this version have page X" from them
   * (the version switcher under the per-version build) matches the URLs.
   */
  pages: string[];
```

2. Find the `pageWrites` declaration (an array literal typed with `outRel` and `out`) and add `route: string` to its element type:

```ts
  const pageWrites: { outRel: string; route: string; out: string }[] = [];
```

3. Change the push at the end of the page loop from `pageWrites.push({ outRel, out });` to:

```ts
    pageWrites.push({ outRel, route, out });
```

(`route` is already destructured a few lines above as `const { outRel, route } = mapped;`.)

4. In the write phase, collect the routes as pages are written:

```ts
  let pagesWritten = 0;
  const pages: string[] = [];
  for (const { outRel, route, out } of pageWrites) {
    const dest = path.join(contentDir, outRel);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, out);
    pagesWritten++;
    pages.push(route);
  }
```

5. Add `pages` to the object the function returns. The return at the end of `syncDocSource` becomes:

```ts
  return {
    pagesWritten,
    metaFilesWritten,
    imagesCopied,
    skippedNonManifest: allMd.length - manifestMd.length,
    pages,
    issues,
  };
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd packages/docs-build && node --import tsx --test src/sync.test.ts && pnpm typecheck`
Expected: all tests PASS, `tsc` clean.

- [ ] **Step 5: Rebuild the package so the apps see the new field**

Run: `pnpm --filter @coder/docs-build build`
Expected: `dist/` refreshed with no errors.

- [ ] **Step 6: Commit**

```bash
git add packages/docs-build/src/sync.ts packages/docs-build/src/sync.test.ts
git commit -m "feat(docs-build): report the route of every synced page

The per-version build (DOCS-845) compiles one version at a time, so the
version switcher must learn which pages the other versions hold from the
sync. Expose the routes links were rewritten to, so both agree by
construction.

Assisted-by: AI"
```

---

### Task 2: The sync writes a cross-version slug manifest

**Files:**
- Modify: `apps/docs/scripts/sync-helpers.mjs` (add an import and two exports)
- Modify: `apps/docs/scripts/sync-docs.mjs` (collect routes in the version loop; write the manifest after it)
- Modify: `apps/docs/.gitignore` (add `/.generated/`)
- Modify: `apps/docs/biome.json` (add `.generated` to `files.ignore`)
- Test: `apps/docs/scripts/sync-helpers.test.mjs`

**Interfaces:**
- Consumes: `SyncResult.pages: string[]` from Task 1.
- Produces: `slugManifestPath(appDir: string): string` → `<appDir>/.generated/slug-manifest.json`; `buildSlugManifest(entries: Array<{ id: string; pages: readonly string[] }>): Record<string, string[]>` (routes sorted and deduplicated per version id); and the file itself, `apps/docs/.generated/slug-manifest.json`, shaped `{ "<versionId>": ["", "admin", "admin/users"] }`, which Task 3 imports as `@/.generated/slug-manifest.json`.

- [ ] **Step 1: Write the failing tests**

In `apps/docs/scripts/sync-helpers.test.mjs`, extend the import from `./sync-helpers.mjs` to also import `buildSlugManifest` and `slugManifestPath` (the file already imports `assert`, `readFile`, `path`, `test`, and defines `appDir`). Append:

```js
// DOCS-845: the per-version build compiles one version per pass, so the
// switcher's same-page targets for every other version come from a manifest
// the sync writes, not from compiled collections.
test("buildSlugManifest keys sorted, deduplicated routes by version id", () => {
  assert.deepEqual(
    buildSlugManifest([
      { id: "2.36", pages: ["admin", "", "admin/users", "admin"] },
      { id: "main", pages: [] },
    ]),
    { "2.36": ["", "admin", "admin/users"], main: [] },
  );
});

test("slugManifestPath lives under the gitignored .generated directory", async () => {
  const manifest = slugManifestPath(appDir);
  assert.equal(path.relative(appDir, manifest), path.join(".generated", "slug-manifest.json"));
  const ignore = await readFile(path.join(appDir, ".gitignore"), "utf8");
  assert.match(ignore, /^\/\.generated\/$/m);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --test scripts/sync-helpers.test.mjs`
Expected: FAIL — `SyntaxError: The requested module './sync-helpers.mjs' does not provide an export named 'buildSlugManifest'`.

- [ ] **Step 3: Add the helpers**

At the top of `apps/docs/scripts/sync-helpers.mjs` add:

```js
import path from "node:path";
```

Append to the same file:

```js
/**
 * Where the sync writes the cross-version slug manifest. `lib/sources.ts`
 * imports the same file as `@/.generated/slug-manifest.json`; keep the two
 * in step. The directory is gitignored: the file is regenerated by every
 * sync (DOCS-845).
 *
 * @param {string} appDir
 * @returns {string}
 */
export function slugManifestPath(appDir) {
  return path.join(appDir, ".generated", "slug-manifest.json");
}

/**
 * Assemble the slug manifest: for each version, the sorted, deduplicated
 * routes its sync wrote (`""` is the root page). The per-version build
 * compiles one version at a time, so the version switcher answers "does
 * version X have this page" from here rather than from X's compiled
 * collection, which is empty in every other pass (DOCS-845).
 *
 * @param {ReadonlyArray<{ id: string; pages: readonly string[] }>} entries
 * @returns {Record<string, string[]>}
 */
export function buildSlugManifest(entries) {
  return Object.fromEntries(entries.map(({ id, pages }) => [id, [...new Set(pages)].sort()]));
}
```

- [ ] **Step 4: Ignore the generated directory in git and Biome**

Append to `apps/docs/.gitignore`:

```
/.generated/
```

The app's Biome config lists its generated directories explicitly even though the root config also honors `.gitignore`; follow that convention. In `apps/docs/biome.json` change the `files.ignore` array to:

```json
    "ignore": [".next", ".source", ".cache", ".generated", "content", "out", "public", "next-env.d.ts"]
```

- [ ] **Step 5: Run the unit tests to verify they pass**

Run: `cd apps/docs && node --test scripts/sync-helpers.test.mjs`
Expected: PASS.

- [ ] **Step 6: Write the manifest from the sync**

In `apps/docs/scripts/sync-docs.mjs`:

1. Extend the `./sync-helpers.mjs` import to:

```js
import {
  assertDeployHasCorpus,
  buildSlugManifest,
  githubBlobSourceLink,
  latestLastSyncOrder,
  redactRepoUrl,
  slugManifestPath,
} from "./sync-helpers.mjs";
```

2. Declare a collector just before the version loop and record each result inside it. The loop currently reads `for (const version of latestLastSyncOrder(versions)) {` and later `const result = await syncDocSource(source, { ... });`. Change to:

```js
const slugEntries = [];
for (const version of latestLastSyncOrder(versions)) {
  // ... (unchanged) ...
  const result = await syncDocSource(source, {
    // ... (unchanged options) ...
  });
  slugEntries.push({ id: version.id, pages: result.pages });
  // ... (unchanged logging) ...
}
```

3. After the loop (before the theme-assets block), write the manifest. `mkdir`, `writeFile`, and `path` are already imported:

```js
// Cross-version slug manifest: lib/sources.ts answers "does version X have
// page Y" from this file instead of from X's compiled collection, so a
// per-version build pass (which compiles one version's content) still
// resolves same-page switcher targets for every other version (DOCS-845).
const manifestFile = slugManifestPath(appDir);
await mkdir(path.dirname(manifestFile), { recursive: true });
await writeFile(manifestFile, `${JSON.stringify(buildSlugManifest(slugEntries), null, 2)}\n`);
```

- [ ] **Step 7: Verify against the fixture**

Run: `cd apps/docs && pnpm sync && cat .generated/slug-manifest.json && git status --porcelain`
Expected: the JSON has keys `0.2`, `0.1`, `main`, each `["", "admin", "admin/users"]`; `git status` shows only the five edited files (no `.generated/` entry).

- [ ] **Step 8: Lint and commit**

Run: `pnpm --filter @coder/docs-site lint`
Expected: clean.

```bash
git add apps/docs/scripts/sync-helpers.mjs apps/docs/scripts/sync-helpers.test.mjs apps/docs/scripts/sync-docs.mjs apps/docs/.gitignore apps/docs/biome.json
git commit -m "feat(docs-site): emit a cross-version slug manifest from sync

Write .generated/slug-manifest.json with every version's page routes so the
version switcher can resolve same-page targets without the target's
compiled collection, which the per-version build (DOCS-845) leaves empty.

Assisted-by: AI"
```

---

### Task 3: `versionHasSlug` answers from the manifest

**Files:**
- Modify: `apps/docs/lib/sources.ts` (the import block and the `versionHasSlug` function at the bottom)

**Interfaces:**
- Consumes: `apps/docs/.generated/slug-manifest.json` from Task 2 (shape `Record<string, string[]>`).
- Produces: `versionHasSlug(versionId: string, slug: string[]): boolean` keeps its signature; only its source of truth changes. `app/[[...slug]]/layout.tsx` is untouched.

- [ ] **Step 1: Replace the lookup**

In `apps/docs/lib/sources.ts`, add to the imports (after the `@/.source/server` import):

```ts
import slugManifest from "@/.generated/slug-manifest.json";
```

Replace the existing `versionHasSlug` function and its doc comment with:

```ts
// Written by scripts/sync-docs.mjs for every version in one sync, so it covers
// versions this build did not compile: under the per-version build
// (scripts/build-versions.mjs) only one version's collection has pages, and
// the switcher still needs to know which pages the others hold (DOCS-845).
const slugsByVersion = new Map<string, Set<string>>(
  Object.entries(slugManifest as Record<string, string[]>).map(([id, routes]) => [
    id,
    new Set(routes),
  ]),
);

/**
 * Whether a version holds a page at the given (unprefixed) slug, answered from
 * the sync's slug manifest. The layout uses this to resolve same-page
 * version-switch targets at render time, so no per-version slug list is ever
 * serialized into the client payload.
 */
export function versionHasSlug(versionId: string, slug: string[]): boolean {
  return slugsByVersion.get(versionId)?.has(slug.join("/")) ?? false;
}
```

(`slug.join("/")` is `""` for the root page, matching the manifest's root route.)

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @coder/docs-site typecheck`
Expected: clean (`pretypecheck` runs the sync first, so the JSON exists; `resolveJsonModule` is already on).

- [ ] **Step 3: Verify same-page switching still resolves in a monolithic build**

The switcher is a popover, so its option anchors are not in the exported DOM; the resolved options travel as props in the RSC flight data embedded in the page, as JSON with escaped quotes. Unescape and look for the resolved hrefs:

Run: `cd apps/docs && rm -rf .next out && pnpm sync && node_modules/.bin/next build && sed 's/\\"/"/g' 'out/@0.1/admin/index.html' | grep -oE '"href":"/(@main/)?admin"' | sort -u`
Expected: exactly `"href":"/@main/admin"` and `"href":"/admin"` (main and v0.2, the latter root-served) — if the manifest lookup were broken every switch would degrade to the version's home (`"/"` and `"/@main"`) instead. Those two strings can only come from the switcher: the page's own sidebar and breadcrumb link to `/@0.1/…`.

- [ ] **Step 4: Lint and commit**

Run: `pnpm --filter @coder/docs-site lint`
Expected: clean.

```bash
git add apps/docs/lib/sources.ts
git commit -m "refactor(docs-site): resolve switcher targets from the slug manifest

versionHasSlug now reads .generated/slug-manifest.json instead of the
target version's compiled collection, so it keeps working when a build
pass compiles only one version (DOCS-845).

Assisted-by: AI"
```

---

### Task 4: Pure helpers for holding paths and stitching stages

**Files:**
- Create: `apps/docs/scripts/build-helpers.mjs`
- Test: `apps/docs/scripts/build-helpers.test.mjs`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces (all exported from `build-helpers.mjs`):
  - `pathsToHold(appDir: string, versions: ReadonlyArray<{ id: string }>, keepId: string): string[]` — absolute paths of every other version's `content/<id>` plus `<appDir>/public`.
  - `holdPaths(holdDir: string, paths: readonly string[]): Promise<Array<{ from: string; to: string }>>` — renames each existing path under `holdDir/<index>/<basename>`, skipping missing ones; returns the moves.
  - `restorePaths(moves: ReadonlyArray<{ from: string; to: string }>): Promise<void>` — renames them back, last moved first.
  - `unionInto(destDir: string, sourceDirs: readonly string[]): Promise<void>` — copies each source tree onto `destDir` in order, later sources overwriting earlier files; throws if a source is missing.

- [ ] **Step 1: Write the failing tests**

Create `apps/docs/scripts/build-helpers.test.mjs`:

```js
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { holdPaths, pathsToHold, restorePaths, unionInto } from "./build-helpers.mjs";

let dir;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "docs-build-helpers-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function write(rel, content) {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

const exists = (rel) =>
  stat(path.join(dir, rel)).then(
    () => true,
    () => false,
  );

// DOCS-845: a pass must see only its own version's content, and never the
// shared public/ (next build copies public/ into out/; the stitch copies it
// once instead).
test("pathsToHold names every other version's content dir plus public/", () => {
  const versions = [{ id: "2.37", latest: true }, { id: "2.36" }, { id: "main" }];
  assert.deepEqual(pathsToHold(dir, versions, "2.36"), [
    path.join(dir, "content", "2.37"),
    path.join(dir, "content", "main"),
    path.join(dir, "public"),
  ]);
});

test("holdPaths moves existing paths aside and restorePaths brings them back intact", async () => {
  await write("content/2.37/index.md", "latest");
  await write("content/release/2.36/index.md", "nested id");
  await write("public/images/logo.svg", "<svg/>");
  const hold = path.join(dir, ".stage", "hold");

  const moves = await holdPaths(hold, [
    path.join(dir, "content", "2.37"),
    path.join(dir, "content", "release", "2.36"),
    path.join(dir, "content", "missing"),
    path.join(dir, "public"),
  ]);

  assert.equal(moves.length, 3, "a missing path is skipped, not an error");
  assert.equal(await exists("content/2.37"), false);
  assert.equal(await exists("content/release/2.36"), false);
  assert.equal(await exists("public"), false);

  await restorePaths(moves);
  assert.equal(await readFile(path.join(dir, "content/2.37/index.md"), "utf8"), "latest");
  assert.equal(await readFile(path.join(dir, "content/release/2.36/index.md"), "utf8"), "nested id");
  assert.equal(await readFile(path.join(dir, "public/images/logo.svg"), "utf8"), "<svg/>");
});

test("holdPaths keeps two paths with the same basename apart", async () => {
  await write("content/main/index.md", "a version called main");
  await write("other/main/index.md", "something else called main");
  const moves = await holdPaths(path.join(dir, "hold"), [
    path.join(dir, "content", "main"),
    path.join(dir, "other", "main"),
  ]);
  assert.equal(moves.length, 2);
  assert.notEqual(moves[0].to, moves[1].to);
  await restorePaths(moves);
  assert.equal(await readFile(path.join(dir, "other/main/index.md"), "utf8"), "something else called main");
});

test("unionInto overlays sources in order so the last one wins a path collision", async () => {
  await write("stage/2.36/@2.36/admin/index.html", "v2.36 admin");
  await write("stage/2.36/404.html", "404 from 2.36");
  await write("stage/2.37/index.html", "root from latest");
  await write("stage/2.37/404.html", "404 from latest");
  const out = path.join(dir, "out");

  await unionInto(out, [path.join(dir, "stage", "2.36"), path.join(dir, "stage", "2.37")]);

  assert.equal(await readFile(path.join(out, "@2.36/admin/index.html"), "utf8"), "v2.36 admin");
  assert.equal(await readFile(path.join(out, "index.html"), "utf8"), "root from latest");
  assert.equal(await readFile(path.join(out, "404.html"), "utf8"), "404 from latest");
});

test("unionInto refuses a missing source instead of silently skipping a version", async () => {
  await assert.rejects(unionInto(path.join(dir, "out"), [path.join(dir, "stage", "absent")]));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/docs && node --test scripts/build-helpers.test.mjs`
Expected: FAIL — `Cannot find module './build-helpers.mjs'`.

- [ ] **Step 3: Write the helpers**

Create `apps/docs/scripts/build-helpers.mjs`:

```js
// Pure helpers for scripts/build-versions.mjs, split out so they can be unit
// tested without running a build (DOCS-845).
import { cp, mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Everything a single-version pass must not see: every other version's
 * content/<id> (so its collection slot compiles empty) and the shared
 * public/ (next build copies public/ into out/; the stitch copies it once
 * instead, keeping each pass's output image-free).
 *
 * @param {string} appDir
 * @param {ReadonlyArray<{ id: string }>} versions
 * @param {string} keepId - the version this pass compiles
 * @returns {string[]} absolute paths
 */
export function pathsToHold(appDir, versions, keepId) {
  const others = versions
    .filter((version) => version.id !== keepId)
    .map((version) => path.join(appDir, "content", version.id));
  return [...others, path.join(appDir, "public")];
}

/**
 * Move each existing path under holdDir with a same-filesystem rename, so it
 * is instant and reversible. Each move gets its own numbered directory:
 * basenames can collide (a version id and a directory can both be "main").
 * Missing paths are skipped.
 *
 * @param {string} holdDir
 * @param {readonly string[]} paths - absolute paths
 * @returns {Promise<Array<{ from: string; to: string }>>} the moves, for restorePaths
 */
export async function holdPaths(holdDir, paths) {
  const moves = [];
  for (const [index, from] of paths.entries()) {
    if (!(await exists(from))) continue;
    const to = path.join(holdDir, String(index), path.basename(from));
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
    moves.push({ from, to });
  }
  return moves;
}

/**
 * Undo holdPaths, last move first, recreating any parent directory a nested
 * version id (`release/2.36`) needs.
 *
 * @param {ReadonlyArray<{ from: string; to: string }>} moves
 */
export async function restorePaths(moves) {
  for (const { from, to } of [...moves].reverse()) {
    await mkdir(path.dirname(from), { recursive: true });
    await rename(to, from);
  }
}

/**
 * Overlay each source tree onto destDir in order, so a path present in
 * several sources ends up with the LAST one's file. The caller passes the
 * latest version last, so the root files every pass emits (404.html,
 * _not-found, the search index) ship from the latest version, the same
 * principle as the sync's public/ ordering. A missing source throws: a pass
 * that produced nothing is a build bug, not something to skip.
 *
 * @param {string} destDir
 * @param {readonly string[]} sourceDirs
 */
export async function unionInto(destDir, sourceDirs) {
  await mkdir(destDir, { recursive: true });
  for (const source of sourceDirs) {
    await cp(source, destDir, { recursive: true, force: true });
  }
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/docs && node --test scripts/build-helpers.test.mjs`
Expected: 5 tests PASS.

- [ ] **Step 5: Lint and commit**

Run: `pnpm --filter @coder/docs-site lint`
Expected: clean.

```bash
git add apps/docs/scripts/build-helpers.mjs apps/docs/scripts/build-helpers.test.mjs
git commit -m "feat(docs-site): add pure helpers for the per-version build

Hold/restore other versions' content and public/ around a pass, and
overlay staged exports latest-last (DOCS-845).

Assisted-by: AI"
```

---

### Task 5: The per-version orchestrator, driven by the stitch-parity e2e

**Files:**
- Create: `apps/docs/scripts/stitch-parity.e2e.mjs`
- Create: `apps/docs/scripts/build-versions.mjs`
- Modify: `apps/docs/package.json` (`build` script; add `test:e2e`)
- Modify: `apps/docs/.gitignore` (add `/.stage/`)
- Modify: `apps/docs/biome.json` (add `.stage` to `files.ignore`)

**Interfaces:**
- Consumes: `holdPaths`, `pathsToHold`, `restorePaths`, `unionInto` (Task 4); `latestLastSyncOrder` (existing, `./sync-helpers.mjs`); `versions` (`../lib/versions.ts`); the slug manifest written by Task 2's sync.
- Produces: `pnpm build` in `apps/docs` runs `node --import tsx scripts/build-versions.mjs`; `pnpm test:e2e` runs `node --test "scripts/*.e2e.mjs"`.

- [ ] **Step 1: Write the failing e2e**

Create `apps/docs/scripts/stitch-parity.e2e.mjs`:

```js
// Stitch parity (DOCS-845): the per-version build must produce the same site
// as one monolithic `next build`. Every page and asset path must match (chunk
// names under _next/ differ per pass by design), the latest version's root
// files must be present once, public/ must land, and the version switcher
// must still resolve same-page targets across versions from the slug
// manifest. Builds the offline fixture twice (about two minutes), so it runs
// through `pnpm test:e2e`, never the default `test` glob.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");

// DOCS_REPO unset selects the three-ref fixture list in lib/versions.ts. The
// keys are filtered out rather than deleted: Biome's noDelete rule, and no
// undefined values reach the child environment.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key !== "DOCS_REPO" && key !== "DOCS_ROOT"),
);

function run(file, args) {
  execFileSync(file, args, { cwd: appDir, env, stdio: "inherit" });
}

async function listFiles(root, rel = "") {
  const entries = await readdir(path.join(root, rel), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryRel = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(root, entryRel)));
    else files.push(entryRel);
  }
  return files;
}

// Build ids and chunk hashes are per build, so _next/ is excluded from parity.
const comparable = (files) => files.filter((file) => !file.startsWith("_next/")).sort();

test(
  "the stitched per-version build matches the monolithic export",
  { timeout: 10 * 60_000 },
  async () => {
    run("pnpm", ["sync"]);

    await rm(path.join(appDir, ".next"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    run(path.join(appDir, "node_modules", ".bin", "next"), ["build"]);
    const monolithic = comparable(await listFiles(outDir));

    run(process.execPath, ["--import", "tsx", path.join(appDir, "scripts", "build-versions.mjs")]);
    const stitched = comparable(await listFiles(outDir));

    assert.deepEqual(stitched, monolithic);
    assert.ok(stitched.includes("index.html"), "the latest version serves the root");
    assert.ok(stitched.includes("404.html"));
    assert.ok(stitched.includes(path.join("@0.1", "admin", "index.html")));
    assert.ok(stitched.includes(path.join("images", "logo.svg")), "public/ is copied once");

    // From v0.1's admin page the switcher must point at the same page in
    // v0.2 (root-served) and main. Neither collection was compiled in the
    // v0.1 pass, so only the slug manifest can answer this; without it both
    // would degrade to the versions' home pages ("/" and "/@main"). The
    // switcher is a popover, so its anchors are not in the exported DOM: the
    // resolved options travel as props in the RSC flight data embedded in
    // the page, JSON with escaped quotes. Only the switcher can produce these
    // two hrefs here; the page's own links all start with /@0.1/.
    const admin = await readFile(path.join(outDir, "@0.1", "admin", "index.html"), "utf8");
    const flight = admin.replace(/\\"/g, '"');
    assert.ok(flight.includes('"href":"/admin"'), "same-page target in v0.2 (root-served)");
    assert.ok(flight.includes('"href":"/@main/admin"'), "same-page target in main");
  },
);
```

- [ ] **Step 2: Add the scripts and gitignore entry, then run the e2e to verify it fails**

In `apps/docs/package.json` change the `build` script and add `test:e2e`, leaving every other script as is:

```json
    "build": "node --import tsx scripts/build-versions.mjs",
    "test:e2e": "node --test \"scripts/*.e2e.mjs\"",
```

Append to `apps/docs/.gitignore`:

```
/.stage/
```

Under turbo, `lint` runs concurrently with `build`, so `.stage/<id>/_next/static/chunks/*.js` can exist while Biome scans; ignore it explicitly like the app's other generated directories. In `apps/docs/biome.json` change the `files.ignore` array to:

```json
    "ignore": [".next", ".source", ".cache", ".generated", ".stage", "content", "out", "public", "next-env.d.ts"]
```

Run: `cd apps/docs && pnpm test:e2e`
Expected: the sync and the monolithic build succeed, then the test FAILS when it runs `build-versions.mjs` (`Cannot find module`). This takes about a minute.

- [ ] **Step 3: Write the orchestrator**

Create `apps/docs/scripts/build-versions.mjs`:

```js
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
```

- [ ] **Step 4: Run the e2e to verify it passes**

Run: `cd apps/docs && pnpm test:e2e`
Expected: PASS. The log shows three `[build] pass` lines (`0.1`, `main`, `0.2` — latest last) and `[build] stitched 3 passes into out/`. Then `git status --porcelain` shows only the five files of this task (no `.stage/`).

- [ ] **Step 5: Confirm the default test glob and lint are unaffected**

Run: `cd apps/docs && pnpm test && pnpm lint`
Expected: the unit tests pass without running the e2e; Biome clean.

- [ ] **Step 6: Commit**

```bash
git add apps/docs/scripts/build-versions.mjs apps/docs/scripts/stitch-parity.e2e.mjs apps/docs/package.json apps/docs/.gitignore apps/docs/biome.json
git commit -m "feat(docs-site): build one version per pass and stitch the exports (DOCS-845)

The monolithic build compiles every version into one Turbopack graph and is
OOM-killed under an 8 GB limit; a single version peaks near 6 GB. Run
next build once per version with the other versions' content and public/
held aside, overlay the staged exports latest-last, and copy public/ once.
A parity e2e (pnpm test:e2e) pins the stitched file set to the monolithic
one and same-page switcher targets to the slug manifest.

Assisted-by: AI"
```

---

### Task 6: Document the build

**Files:**
- Modify: `apps/docs/README.md` (the "How it builds" section; add a testing note)

**Interfaces:**
- Consumes: the scripts and behavior from Tasks 2 and 5.
- Produces: documentation only.

- [ ] **Step 1: Rewrite "How it builds"**

Replace the "How it builds" section of `apps/docs/README.md` with:

```markdown
## How it builds

`pnpm build` runs three steps (under turbo, `sync` is its own task that runs first).

1. `scripts/sync-docs.mjs` loads every version in `lib/versions.ts` from one cached git clone and materializes each with `syncDocSource` into `content/<id>` (links prefixed by `versionBaseUrl`), sharing one `public/` for images; then `fumadocs-mdx` generates `.source/`.
   It also writes `.generated/slug-manifest.json`, every version's page routes, which `lib/sources.ts` uses to resolve same-page version-switch targets.
2. `scripts/build-versions.mjs` runs `next build` once per version with every other version's `content/<id>` and `public/` moved aside, so each pass compiles one version's content and exports only its pages (the root for `latest`, `@<id>/…` otherwise).
   One version at a time peaks near 6 GB; the monolithic build of all versions needs more than 8 GB and is OOM-killed on a standard Vercel machine (DOCS-845).
3. The passes are overlaid into `out/` latest-last, so the root files every pass emits (`404.html`, the search index) ship from the latest version, and `public/` is copied in once.

`pnpm test:e2e` builds the offline fixture both ways and asserts the stitched site matches the monolithic export.
```

- [ ] **Step 2: Check the prose**

Run: `grep -nE '\. [A-Z]' apps/docs/README.md | grep -v '^\s*|' | head`
Expected: no line holding two sentences (one sentence per line); the tables keep their padded columns.

- [ ] **Step 3: Commit**

```bash
git add apps/docs/README.md
git commit -m "docs(docs-site): describe the per-version build

Assisted-by: AI"
```

---

### Task 7: Full verification, real-corpus build, and the PR

**Files:**
- None created; this task verifies and publishes.

**Interfaces:**
- Consumes: everything above.
- Produces: an open PR against `main`; DOCS-845 moved to In Progress with the PR linked.

- [ ] **Step 1: Run the whole workspace uncached**

Run (from the worktree root): `pnpm turbo run build test typecheck lint --force`
Expected: every task green. The `@coder/docs-site#build` task now shows the `[build] pass` lines for the fixture's three versions.

- [ ] **Step 2: Build the real corpus and compare page counts with the monolithic baseline**

Run: `cd apps/docs && DOCS_REPO=~/git/coder/coder pnpm build && echo "@2.36 pages: $(find out/@2.36 -name index.html | wc -l)" && echo "root pages: $(find out -maxdepth 3 -name index.html -not -path 'out/@*' | wc -l)" && echo "total html: $(find out -name '*.html' | wc -l)"`
Expected: six `[build] pass` lines ending with `2.37`; `@2.36 pages: 457` (the monolithic baseline measured 457); a root page count in the hundreds (v2.37 has 447 pages); no error output. Note the wall time; the six passes should total roughly the monolithic build's time.

- [ ] **Step 3: Push and open the PR**

```bash
git push -u origin vigilante/docs-845-scoped-compile-union-stitch
```

Open the PR with `gh pr create --title "Build one version per pass and stitch the exports (DOCS-845)" --body-file <file>`, where the body says, one sentence per line:

- **Why:** the monolithic build is OOM-killed under an 8 GB limit 32s into Turbopack compile (Vercel exit 137); a single-version build peaks at 5.79 GiB; no config lever rescues the monolith (all measured on DOCS-845).
- **What:** `syncDocSource` reports `pages`; the sync writes `.generated/slug-manifest.json`; `versionHasSlug` reads it; `scripts/build-versions.mjs` runs one `next build` per version with other content and `public/` held aside, overlays the stages latest-last, copies `public/` once.
- **Testing:** the docs-build unit test, the helper unit tests, `pnpm test:e2e` parity (file set equal outside `_next/`, root files, `public/`, same-page switcher hrefs), the full `turbo run build test typecheck lint --force` result, and the real-corpus page counts from Step 2.
- **Out of scope:** the cache layer, invalidation policy, and cross-pass search (later DOCS-845 sub-projects); `turbo.json`, `vercel.json`, `next.config.mjs` unchanged.
- `Part of DOCS-845.`
- End with a line `---` and then `🤖 Built with AI assistance.`

- [ ] **Step 4: Update Linear**

Move DOCS-845 to In Progress and attach the PR URL (title: "PR — scoped compile + union stitch (sub-project 1)").

---

## Self-review notes

- **Spec coverage:** one `next build` per version with content and `public/` held (Task 5); stitch as latest-last union with `public/` copied once (Tasks 4–5); cold `.next` per pass (Task 5); restore in `finally` (Task 5); slug manifest producer (Tasks 1–2) and consumer (Task 3); the parity e2e with `_next/` excluded, root files, `public/`, and switcher hrefs (Task 5); unit tests for helpers and `pages` (Tasks 1, 2, 4); README (Task 6); `turbo.json`/`vercel.json`/`next.config.mjs` untouched (Global Constraints).
- **Type consistency:** `pathsToHold(appDir, versions, keepId)`, `holdPaths(holdDir, paths)`, `restorePaths(moves)`, `unionInto(destDir, sourceDirs)` are named identically in Task 4's tests, Task 4's implementation, and Task 5's orchestrator; `slugManifestPath`/`buildSlugManifest` match between Task 2's helpers, test, and sync script; `versionHasSlug(versionId, slug)` keeps the signature `layout.tsx` already calls.
- **Placeholders:** none; every code step is complete.
