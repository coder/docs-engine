# Per-version publishing S1: manifest, Global Config, and router — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the version manifest (schema, Global Config storage, write client), the `/versions.json` document, and the router that proxies each request to the right version deployment, alongside the stitched production site, without changing anything a reader sees today.

**Architecture:** A new pure package, `@coder/docs-manifest`, owns the manifest item schemas, the `/versions.json` assembly with its derived fields, path resolution from a request path to a version deployment, a cached reader, and the Global Config REST write client plus a small CLI.
A new Next.js 16 app, `apps/router` (`@coder/docs-router`), is a `proxy.ts` that reads the manifest through the Global Config SDK, rewrites every request to the matching version deployment with the archive's protection-bypass header, and serves `/versions.json`.
The router deploys to its own protected Vercel project, `coder-docs-router`, seeded so that every manifest entry points at today's stitched deployment, which already serves every version under `/@<id>/`; that makes the router testable end to end before S2 publishes a single version.

**Tech Stack:** TypeScript, Node 22 `node:test` via `tsx`, Zod 4 (`catalog:`), Next.js 16.3.4 (`catalog:`) with the `proxy.ts` convention on the Node.js runtime, `@vercel/global-config` 1.5.1, Vercel REST API `v1/global-config`, Biome, Turborepo.

**Spec:** `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`, sections 1 (Version manifest and Global Config) and 2 (Router), plus the decisions recorded under "Decisions taken".

## Corrections to the spec that this plan applies

The spec is the authority; these are places where a fact checked during planning contradicts its text, each with the ruling this plan follows.
Task 7 records them in the spec itself.

1. **Global Config keys cannot contain `:` or `.`.** The REST API accepts keys made of alphanumerics, `_`, and `-` only, up to 256 characters.
   The spec's `line:<X.Y>` and `tag:<X.Y.Z>` keys are therefore illegal.
   Ruling: keys are `line_<X-Y>`, `tag_<X-Y-Z>`, `dev_main`, `mainline`, and `support` (dots become hyphens).
   The item's own `id` field remains the authoritative identifier; the key only has to be unique.
2. **Asset requests must be routed, not excluded.** The spec says the middleware matcher excludes `/_next/*`.
   With one deployment per version, a page served from version 2.36 loads chunks whose hashes exist only in 2.36's deployment, so `/_next/static/...` requests must reach the same deployment as the page.
   Ruling: the router matches every path except its own `/versions.json` and `/favicon.ico`; a request without an `@<id>` prefix (including `/_next/*`) goes to the mainline deployment, and a request under `/@<id>/` goes to that version.
   Consequence for S2: every non-mainline version build sets Next's `assetPrefix` to `/@<id>` so its assets carry the version prefix; the mainline build keeps the default.
3. **The router is its own Vercel project.** The spec says the existing `coder-docs` project becomes the router.
   Ruling: S1 creates `coder-docs-router`, protected, and leaves `coder-docs` (the stitched production site) untouched.
   Cutover is then a change of the reverse-proxy target on coder.com, and rollback is pointing it back; nothing about the stitched project is disturbed until it is retired.
4. **`generatedAt` follows the manifest snapshot, not the request.** So that the ETag on `/versions.json` is stable between manifest refreshes, `generatedAt` is the time the router last fetched the manifest, not the time of the request.
5. **Base path.** The decision recorded on 2026-09-03 is that the beta is served at `coder.com/beta-docs` with that base path baked into version builds, and the cutover to `coder.com/docs` republishes the fleet once.
   The router therefore accepts an optional `ROUTER_BASE_PATH` (for example `/beta-docs`), strips it before matching the `@<id>` segment, and forwards the full original path so a version built with that base path receives the path it expects.

## Global Constraints

- Node 22, pnpm workspace; new packages copy `tsconfig.json`, `tsconfig.test.json`, and the `devDependencies` block from `packages/docs-config/package.json` verbatim, then add what the task lists.
- Versions come from the workspace catalog: `next` 16.3.4, `react` 19.2.7, `react-dom` 19.2.7, `zod` 4.4.3, `typescript` ^5.5.0, `@types/react` 19.2.17, `@types/react-dom` 19.2.3.
  Add `"@vercel/global-config": 1.5.1` to the catalog in Task 6 and reference it as `catalog:`.
- Tests use `node:test` with `node --import tsx --test`; assertions from `node:assert/strict`; Biome lints (`biome lint .`); `tsc -p tsconfig.test.json` typechecks.
- Global Config: keys match `^[A-Za-z0-9_-]{1,256}$`; the store is capped at 1 MB; values are JSON.
  Writes are one `PATCH https://api.vercel.com/v1/global-config/<id>/items?teamId=<team>` per publish with body `{ "items": [{ "operation": "upsert", "key": "...", "value": ... }] }`; a failing operation fails the whole request.
- `/versions.json`: `schemaVersion` is `1`, the schema is additive-only (fields are never removed or renamed), headers are exactly `Cache-Control: public, max-age=60`, `ETag`, `Access-Control-Allow-Origin: *`, and deployment URLs never appear in it.
- The router refreshes the manifest with one `getAll()` per isolate per 60 seconds and serves the last good copy when a refresh fails.
- Deployment Protection stays on for the router and the archive; the router reaches protected version deployments only by sending `x-vercel-protection-bypass` on the rewritten request, never by exposing the secret to readers.
- Nothing in S1 changes what a reader of the stitched production site sees; the router project has no public domain until cutover.
- No Linear issue IDs or ticket numbers in committed source, tests, or docs.
- Commit messages end with the trailer `Assisted-by: AI` on its own line and never name a model, vendor, or product.
- Markdown: one sentence per line.

---

## File structure

```
packages/docs-manifest/
  package.json, tsconfig.json, tsconfig.test.json, README.md
  src/index.ts                 barrel
  src/items.ts                 item schemas, key helpers, parseManifestItems, Manifest type
  src/items.test.ts
  src/test-fixtures.ts         shared fixture store (excluded from dist)
  src/versions-document.ts     assembleVersionsDocument, deriveSupportMatrix, VersionsDocument type
  src/versions-document.test.ts
  src/route.ts                 resolveRoute
  src/route.test.ts
  src/reader.ts                createManifestReader (60 s cache, stale-on-error)
  src/reader.test.ts
  src/write.ts                 buildItemsPatch, writeManifestItems, readManifestItems, createGlobalConfig
  src/write.test.ts
  src/cli.ts                   manifest CLI: create | validate | write | show
  src/cli.test.ts
apps/router/
  package.json, tsconfig.json, next.config.ts, vercel.json, README.md, next-env.d.ts (generated)
  proxy.ts                     Next 16 proxy: rewrite to the version deployment
  lib/manifest.ts              lazily created reader over @vercel/global-config, test override hook
  lib/rewrite.ts               planRewrite (pure), forwarded-header allow-list
  lib/rewrite.test.ts
  lib/versions-handler.ts      createVersionsHandler (pure over a reader)
  lib/versions-handler.test.ts
  proxy.test.ts                proxy() through next/experimental/testing/server
  app/layout.tsx, app/page.tsx, app/not-found.tsx, app/versions.json/route.ts
  scripts/smoke.mjs            manual end-to-end check against a deployed router
turbo.json                     @coder/docs-router#build task
pnpm-workspace.yaml            catalog entry for @vercel/global-config
ARCHITECTURE.md                package graph row, public docs site paragraph
docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md   corrections 1–5
```

---

### Task 1: `@coder/docs-manifest` package with item schemas and `parseManifestItems`

**Files:**
- Create: `packages/docs-manifest/package.json`, `packages/docs-manifest/tsconfig.json`, `packages/docs-manifest/tsconfig.test.json`
- Create: `packages/docs-manifest/src/items.ts`, `packages/docs-manifest/src/index.ts`, `packages/docs-manifest/src/test-fixtures.ts`
- Test: `packages/docs-manifest/src/items.test.ts`

**Interfaces:**
- Consumes: `zod` 4 (`z.looseObject`, `z.iso.datetime`, `z.url`).
- Produces: `lineKey(id)`, `tagKey(id)`, `DEV_KEY`, `MAINLINE_KEY`, `SUPPORT_KEY`, `MANIFEST_KEY_PATTERN`, `lineItemSchema`, `tagItemSchema`, `devItemSchema`, `supportMatrixSchema`, `mainlineSchema`, `supportLevels`, types `LineItem`, `TagItem`, `DevItem`, `SupportLevel`, `SupportMatrix`, `Manifest`, `parseManifestItems(items: Record<string, unknown>): Manifest`, `emptyManifest(): Manifest`, `ManifestParseError`.

- [ ] **Step 1: Scaffold the package**

`packages/docs-manifest/package.json` (copy the `devDependencies` block from `packages/docs-config/package.json` verbatim in place of the placeholder comment):

```json
{
  "name": "@coder/docs-manifest",
  "version": "0.0.0",
  "private": true,
  "description": "Version manifest for the per-version docs platform: Global Config item schemas, the /versions.json document, request routing, and the write client.",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "bin": {
    "docs-manifest": "./dist/cli.js"
  },
  "files": ["dist"],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.test.json",
    "test": "node --import tsx --test \"src/**/*.test.ts\"",
    "lint": "biome lint .",
    "manifest": "node dist/cli.js"
  },
  "dependencies": {
    "@coder/docs-config": "workspace:*",
    "zod": "catalog:"
  },
  "devDependencies": {}
}
```

Copy `packages/docs-config/tsconfig.json` and `packages/docs-config/tsconfig.test.json` into `packages/docs-manifest/` unchanged.

- [ ] **Step 2: Write the failing tests**

`packages/docs-manifest/src/test-fixtures.ts` (shared by every test file; add `"src/test-fixtures.ts"` to the `exclude` list of `tsconfig.json` next to the test glob so it stays out of `dist`):

```ts
import { DEV_KEY, MAINLINE_KEY, SUPPORT_KEY, lineKey, tagKey } from "./items.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";

export const fixtureItems: Record<string, unknown> = {
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  [lineKey("2.36")]: {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:16:00Z",
  },
  [tagKey("2.36.4")]: {
    id: "2.36.4",
    line: "2.36",
    ref: "v2.36.4",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:17:00Z",
    releasedAt: "2026-08-28T17:02:11Z",
    releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
  },
  [DEV_KEY]: {
    id: "main",
    ref: "main",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:18:00Z",
  },
  [MAINLINE_KEY]: "2.37",
  [SUPPORT_KEY]: { "2.37": "mainline", "2.36": "stable" },
};
```

`packages/docs-manifest/src/items.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEV_KEY,
  MAINLINE_KEY,
  ManifestParseError,
  SUPPORT_KEY,
  emptyManifest,
  lineKey,
  parseManifestItems,
  tagKey,
} from "./items.js";
import { fixtureItems } from "./test-fixtures.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";

test("keys encode ids with hyphens and only legal characters", () => {
  assert.equal(lineKey("2.37"), "line_2-37");
  assert.equal(tagKey("2.36.4"), "tag_2-36-4");
  assert.equal(DEV_KEY, "dev_main");
  assert.throws(() => lineKey("release/2.37"), /line id/);
  assert.throws(() => tagKey("2.36"), /tag id/);
});

test("parses every item kind into the manifest", () => {
  const manifest = parseManifestItems(fixtureItems);
  assert.deepEqual([...manifest.lines.keys()], ["2.37", "2.36"]);
  assert.equal(manifest.lines.get("2.36")?.ref, "release/2.36");
  assert.equal(manifest.tags.get("2.36.4")?.line, "2.36");
  assert.equal(manifest.dev?.deployment, DEPLOYMENT);
  assert.equal(manifest.mainline, "2.37");
  assert.deepEqual(manifest.support, { "2.37": "mainline", "2.36": "stable" });
});

test("ignores unknown keys and keeps unknown fields (additive schema)", () => {
  const manifest = parseManifestItems({
    ...fixtureItems,
    someFutureKey: { anything: true },
    [lineKey("2.35")]: {
      id: "2.35",
      label: "v2.35",
      ref: "release/2.35",
      sha: SHA,
      deployment: DEPLOYMENT,
      publishedAt: "2026-09-04T10:19:00Z",
      futureField: "kept",
    },
  });
  assert.equal(manifest.lines.size, 3);
  assert.equal((manifest.lines.get("2.35") as Record<string, unknown>).futureField, "kept");
});

test("rejects an item whose id disagrees with its key", () => {
  assert.throws(
    () => parseManifestItems({ [lineKey("2.37")]: { ...(fixtureItems[lineKey("2.36")] as object) } }),
    (error: unknown) => error instanceof ManifestParseError && /line_2-37/.test(error.message),
  );
});

test("rejects a deployment that is not an https origin", () => {
  const bad = { ...(fixtureItems[lineKey("2.37")] as object), deployment: `${DEPLOYMENT}/path` };
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: bad }), ManifestParseError);
  const http = { ...(fixtureItems[lineKey("2.37")] as object), deployment: "http://example.com" };
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: http }), ManifestParseError);
});

test("rejects a malformed sha, id, or timestamp", () => {
  const base = fixtureItems[lineKey("2.37")] as Record<string, unknown>;
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: { ...base, sha: "abc" } }), ManifestParseError);
  assert.throws(() => parseManifestItems({ [lineKey("2.37")]: { ...base, publishedAt: "yesterday" } }), ManifestParseError);
  assert.throws(() => parseManifestItems({ [MAINLINE_KEY]: "v2.37" }), ManifestParseError);
  assert.throws(() => parseManifestItems({ [SUPPORT_KEY]: { "2.37": "gold" } }), ManifestParseError);
});

test("an empty store parses to an empty manifest", () => {
  assert.deepEqual(parseManifestItems({}), emptyManifest());
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm install && pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `Cannot find module './items.js'`.

- [ ] **Step 4: Implement `items.ts` and the barrel**

`packages/docs-manifest/src/items.ts`:

```ts
import { z } from "zod";

/**
 * Global Config keys may contain only alphanumerics, `_`, and `-` (up to 256
 * characters), so version ids are encoded with hyphens: `line_2-37`,
 * `tag_2-36-4`. The item's own `id` field is authoritative; the key only has
 * to be unique and legal.
 */
export const MANIFEST_KEY_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

const LINE_ID = /^\d+\.\d+$/;
const TAG_ID = /^\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{40}$/;

export const LINE_KEY_PREFIX = "line_";
export const TAG_KEY_PREFIX = "tag_";
export const DEV_KEY = "dev_main";
export const MAINLINE_KEY = "mainline";
export const SUPPORT_KEY = "support";

export class ManifestParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManifestParseError";
  }
}

export function lineKey(id: string): string {
  if (!LINE_ID.test(id)) throw new ManifestParseError(`not a line id (X.Y): ${JSON.stringify(id)}`);
  return `${LINE_KEY_PREFIX}${id.replaceAll(".", "-")}`;
}

export function tagKey(id: string): string {
  if (!TAG_ID.test(id)) throw new ManifestParseError(`not a tag id (X.Y.Z): ${JSON.stringify(id)}`);
  return `${TAG_KEY_PREFIX}${id.replaceAll(".", "-")}`;
}

/** An https origin with no path, query, or fragment: the deployment URL Vercel returns. */
const deploymentUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return url.pathname === "/" && url.search === "" && url.hash === "";
}, "deployment must be an https origin with no path");

// Items are loose objects: the schema is additive-only, and a router built this
// year must keep reading items written by a publisher that has since learned
// new fields.
export const lineItemSchema = z.looseObject({
  id: z.string().regex(LINE_ID),
  label: z.string().min(1),
  ref: z.string().min(1),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
});

export const tagItemSchema = z.looseObject({
  id: z.string().regex(TAG_ID),
  line: z.string().regex(LINE_ID),
  ref: z.string().min(1),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  releasedAt: z.iso.datetime().optional(),
  releaseUrl: z.url({ protocol: /^https$/ }).optional(),
});

export const devItemSchema = z.looseObject({
  id: z.literal("main"),
  ref: z.literal("main"),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
});

export const supportLevels = ["mainline", "stable", "security", "esr"] as const;
export type SupportLevel = (typeof supportLevels)[number];
export const supportMatrixSchema = z.record(z.string().regex(LINE_ID), z.enum(supportLevels));
export const mainlineSchema = z.string().regex(LINE_ID);

export type LineItem = z.infer<typeof lineItemSchema>;
export type TagItem = z.infer<typeof tagItemSchema>;
export type DevItem = z.infer<typeof devItemSchema>;
export type SupportMatrix = z.infer<typeof supportMatrixSchema>;

export interface Manifest {
  /** Release lines by id, in the order the store returned them. */
  lines: Map<string, LineItem>;
  /** Frozen tags by id. */
  tags: Map<string, TagItem>;
  /** The `main` development section, when published. */
  dev: DevItem | undefined;
  /** The line served at the root, when set. */
  mainline: string | undefined;
  /** The support matrix; empty when not yet written. */
  support: SupportMatrix;
}

export function emptyManifest(): Manifest {
  return { lines: new Map(), tags: new Map(), dev: undefined, mainline: undefined, support: {} };
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, key: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ManifestParseError(`item ${key}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/**
 * Turn the raw item map a Global Config store returns into a typed manifest.
 * Unknown keys are ignored so the store can grow; a known key whose value does
 * not match its schema, or whose embedded id disagrees with the key, fails
 * loudly rather than silently dropping a version.
 */
export function parseManifestItems(items: Record<string, unknown>): Manifest {
  const manifest = emptyManifest();
  for (const [key, value] of Object.entries(items)) {
    if (key.startsWith(LINE_KEY_PREFIX)) {
      const item = parseOrThrow(lineItemSchema, value, key);
      if (lineKey(item.id) !== key) throw new ManifestParseError(`item ${key} carries id ${item.id}`);
      manifest.lines.set(item.id, item);
    } else if (key.startsWith(TAG_KEY_PREFIX)) {
      const item = parseOrThrow(tagItemSchema, value, key);
      if (tagKey(item.id) !== key) throw new ManifestParseError(`item ${key} carries id ${item.id}`);
      manifest.tags.set(item.id, item);
    } else if (key === DEV_KEY) {
      manifest.dev = parseOrThrow(devItemSchema, value, key);
    } else if (key === MAINLINE_KEY) {
      manifest.mainline = parseOrThrow(mainlineSchema, value, key);
    } else if (key === SUPPORT_KEY) {
      manifest.support = parseOrThrow(supportMatrixSchema, value, key);
    }
  }
  return manifest;
}
```

`packages/docs-manifest/src/index.ts`:

```ts
export * from "./items.js";
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint`
Expected: 7 tests pass; typecheck and lint clean.

- [ ] **Step 6: Commit**

```bash
git add packages/docs-manifest pnpm-lock.yaml
git commit -m "feat(docs-manifest): item schemas, legal Global Config keys, and parseManifestItems

Assisted-by: AI"
```

---

### Task 2: `/versions.json` assembly and the support matrix

**Files:**
- Create: `packages/docs-manifest/src/versions-document.ts`
- Modify: `packages/docs-manifest/src/index.ts`
- Test: `packages/docs-manifest/src/versions-document.test.ts`

**Interfaces:**
- Consumes: `Manifest`, `SupportMatrix`, `supportLevels` from Task 1; `DocVersion` from `@coder/docs-config` (fields `id`, `label`, `ref`, `channel?`, `latest?`, `hidden?`).
- Produces: `assembleVersionsDocument(manifest: Manifest, generatedAt: Date): VersionsDocument`, `deriveSupportMatrix(versions: DocVersion[]): SupportMatrix`, `compareVersionIdsDesc(a: string, b: string): number`, types `VersionsDocument`, `LineEntry`, `TagEntry`, `SupportStatus`.

- [ ] **Step 1: Write the failing tests**

`packages/docs-manifest/src/versions-document.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { lineKey, parseManifestItems, tagKey } from "./items.js";
import { assembleVersionsDocument, compareVersionIdsDesc, deriveSupportMatrix } from "./versions-document.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const NOW = new Date("2026-09-05T12:00:00Z");

function manifestWith(extra: Record<string, unknown> = {}) {
  return parseManifestItems({ ...fixtureItems, ...extra });
}

test("orders version ids newest first, numerically", () => {
  const ids = ["2.9", "2.37", "2.36.4", "2.36", "10.0", "2.36.10"].sort(compareVersionIdsDesc);
  assert.deepEqual(ids, ["10.0", "2.37", "2.36.10", "2.36.4", "2.36", "2.9"]);
});

test("assembles lines with derived support, hotfixes, tags, and root", () => {
  const doc = assembleVersionsDocument(manifestWith(), NOW);
  assert.equal(doc.schemaVersion, 1);
  assert.equal(doc.generatedAt, "2026-09-05T12:00:00.000Z");
  assert.equal(doc.mainline, "2.37");
  assert.deepEqual(
    doc.lines.map((line) => line.id),
    ["2.37", "2.36"],
  );
  const mainline = doc.lines[0];
  assert.deepEqual(mainline, {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    channel: "mainline",
    support: "supported",
    hotfixes: null,
    tags: [],
    root: true,
  });
  const stable = doc.lines[1];
  assert.equal(stable.channel, "stable");
  assert.equal(stable.support, "supported");
  assert.equal(stable.hotfixes, 4);
  assert.deepEqual(stable.tags, ["2.36.4"]);
  assert.equal(stable.root, false);
});

test("a line with tags outside the support matrix is unsupported; one with no tags is development", () => {
  const doc = assembleVersionsDocument(
    manifestWith({
      [lineKey("2.33")]: {
        id: "2.33",
        label: "v2.33",
        ref: "release/2.33",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:20:00Z",
      },
      [tagKey("2.33.12")]: {
        id: "2.33.12",
        line: "2.33",
        ref: "v2.33.12",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:21:00Z",
      },
      [lineKey("2.38")]: {
        id: "2.38",
        label: "v2.38",
        ref: "release/2.38",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:22:00Z",
      },
    }),
    NOW,
  );
  const byId = new Map(doc.lines.map((line) => [line.id, line]));
  assert.equal(byId.get("2.33")?.support, "unsupported");
  assert.equal(byId.get("2.33")?.hotfixes, 12);
  assert.equal(byId.get("2.33")?.channel, undefined);
  assert.equal(byId.get("2.38")?.support, "development");
  assert.equal(byId.get("2.38")?.hotfixes, null);
  assert.deepEqual(
    doc.lines.map((line) => line.id),
    ["2.38", "2.37", "2.36", "2.33"],
  );
});

test("lists every tag once, newest first, with release metadata and without deployment URLs", () => {
  const doc = assembleVersionsDocument(
    manifestWith({
      [tagKey("2.36.3")]: {
        id: "2.36.3",
        line: "2.36",
        ref: "v2.36.3",
        sha: SHA,
        deployment: DEPLOYMENT,
        publishedAt: "2026-09-04T10:23:00Z",
      },
    }),
    NOW,
  );
  assert.deepEqual(
    doc.tags.map((tag) => tag.id),
    ["2.36.4", "2.36.3"],
  );
  assert.deepEqual(doc.tags[0], {
    id: "2.36.4",
    line: "2.36",
    ref: "v2.36.4",
    releasedAt: "2026-08-28T17:02:11Z",
    releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
    publishedAt: "2026-09-04T10:17:00Z",
  });
  assert.equal(JSON.stringify(doc).includes("vercel.app"), false);
});

test("carries the development section and tolerates an empty manifest", () => {
  const doc = assembleVersionsDocument(manifestWith(), NOW);
  assert.deepEqual(doc.development, { id: "main", label: "main", ref: "main" });
  const empty = assembleVersionsDocument(parseManifestItems({}), NOW);
  assert.deepEqual(empty, {
    schemaVersion: 1,
    generatedAt: "2026-09-05T12:00:00.000Z",
    mainline: null,
    lines: [],
    development: null,
    tags: [],
  });
});

test("derives the support matrix from the version config's channels", () => {
  const matrix = deriveSupportMatrix([
    { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
    { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
    { id: "2.35", label: "v2.35", ref: "v2.35.7", channel: "security" },
    { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
    { id: "main", label: "main", ref: "main", channel: "development" },
  ]);
  assert.deepEqual(matrix, { "2.37": "mainline", "2.36": "stable", "2.35": "security", "2.29": "esr" });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `Cannot find module './versions-document.js'`.

- [ ] **Step 3: Implement**

`packages/docs-manifest/src/versions-document.ts`:

```ts
import type { DocVersion } from "@coder/docs-config";
import { type Manifest, type SupportLevel, type SupportMatrix, supportLevels } from "./items.js";

export type SupportStatus = "supported" | "development" | "unsupported";

export interface LineEntry {
  id: string;
  label: string;
  ref: string;
  /** Present only for lines in the support matrix. */
  channel?: SupportLevel;
  support: SupportStatus;
  /** Highest patch number among the line's published tags; null when none. */
  hotfixes: number | null;
  /** Published tag ids, newest first. */
  tags: string[];
  /** True for the line served at the site root. */
  root: boolean;
}

export interface TagEntry {
  id: string;
  line: string;
  ref: string;
  releasedAt?: string;
  releaseUrl?: string;
  publishedAt: string;
}

/**
 * The public `/versions.json` document. `schemaVersion` 1 is additive-only:
 * a picker built into a tag this year reads this file for years, so fields are
 * added, never removed or renamed. Deployment URLs are deliberately absent.
 */
export interface VersionsDocument {
  schemaVersion: 1;
  generatedAt: string;
  mainline: string | null;
  lines: LineEntry[];
  development: { id: string; label: string; ref: string } | null;
  tags: TagEntry[];
}

function numericParts(id: string): number[] {
  return id.split(".").map((part) => Number.parseInt(part, 10));
}

/** Newest first: 2.37 before 2.36, 2.36.10 before 2.36.4, 10.0 before 2.37. */
export function compareVersionIdsDesc(a: string, b: string): number {
  const left = numericParts(a);
  const right = numericParts(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (right[i] ?? -1) - (left[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

function patchNumber(tagId: string): number {
  return numericParts(tagId)[2] ?? 0;
}

export function assembleVersionsDocument(manifest: Manifest, generatedAt: Date): VersionsDocument {
  const tagsByLine = new Map<string, string[]>();
  for (const tag of manifest.tags.values()) {
    const list = tagsByLine.get(tag.line) ?? [];
    list.push(tag.id);
    tagsByLine.set(tag.line, list);
  }
  for (const list of tagsByLine.values()) list.sort(compareVersionIdsDesc);

  const lines: LineEntry[] = [...manifest.lines.values()]
    .sort((a, b) => compareVersionIdsDesc(a.id, b.id))
    .map((line) => {
      const tags = tagsByLine.get(line.id) ?? [];
      const channel = manifest.support[line.id];
      const support: SupportStatus = channel ? "supported" : tags.length === 0 ? "development" : "unsupported";
      const entry: LineEntry = {
        id: line.id,
        label: line.label,
        ref: line.ref,
        support,
        hotfixes: tags.length === 0 ? null : Math.max(...tags.map(patchNumber)),
        tags,
        root: line.id === manifest.mainline,
      };
      if (channel) entry.channel = channel;
      return entry;
    });

  const tags: TagEntry[] = [...manifest.tags.values()]
    .sort((a, b) => compareVersionIdsDesc(a.id, b.id))
    .map((tag) => {
      const entry: TagEntry = { id: tag.id, line: tag.line, ref: tag.ref, publishedAt: tag.publishedAt };
      if (tag.releasedAt) entry.releasedAt = tag.releasedAt;
      if (tag.releaseUrl) entry.releaseUrl = tag.releaseUrl;
      return entry;
    });

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    mainline: manifest.mainline ?? null,
    lines,
    development: manifest.dev ? { id: manifest.dev.id, label: "main", ref: manifest.dev.ref } : null,
    tags,
  };
}

/**
 * The support matrix the publisher writes as the `support` item, derived from
 * the same version config the stitched site uses today: every version whose
 * channel is a support level contributes one entry; `development` and
 * channel-less versions do not.
 */
export function deriveSupportMatrix(versions: DocVersion[]): SupportMatrix {
  const matrix: SupportMatrix = {};
  for (const version of versions) {
    if (version.channel && (supportLevels as readonly string[]).includes(version.channel)) {
      matrix[version.id] = version.channel as SupportLevel;
    }
  }
  return matrix;
}
```

Add to `src/index.ts`:

```ts
export * from "./versions-document.js";
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint`
Expected: all pass (13 tests), clean.

- [ ] **Step 5: Commit**

```bash
git add packages/docs-manifest
git commit -m "feat(docs-manifest): assemble /versions.json with derived support, hotfixes, and tag order

Assisted-by: AI"
```

---

### Task 3: Route resolution from a request path to a version deployment

**Files:**
- Create: `packages/docs-manifest/src/route.ts`
- Modify: `packages/docs-manifest/src/index.ts`
- Test: `packages/docs-manifest/src/route.test.ts`

**Interfaces:**
- Consumes: `Manifest` from Task 1.
- Produces: `resolveRoute(pathname: string, manifest: Manifest, options?: { basePath?: string }): RouteTarget | null`, `RouteTarget { deployment: string; path: string; versionId: string }`, `VERSION_SIGIL = "@"`, `normalizeRouterBasePath(basePath: string | undefined): string`.

Rules (from spec section 2 with corrections 2 and 5):

- Strip `basePath` (for example `/beta-docs`) from the front of the path before matching; a path that does not start with it resolves to `null`.
  The path forwarded to the deployment keeps the base path, because version builds under a base path expect it.
- First segment `@<id>`: the mainline line's id resolves to the mainline deployment with the `/@<id>` prefix removed (that deployment is built at the root); any other known line, tag, or `main` resolves to its deployment with the path unchanged; an unknown id resolves to `null`.
- No `@` prefix (including `/_next/...` and `/`): the mainline deployment with the path unchanged; `null` when no mainline is set or its line is missing.
- Ids are matched as one whole segment (they contain no `/`), decoded with `decodeURIComponent`.

- [ ] **Step 1: Write the failing tests**

`packages/docs-manifest/src/route.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { MAINLINE_KEY, parseManifestItems } from "./items.js";
import { normalizeRouterBasePath, resolveRoute } from "./route.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems(fixtureItems);

test("root paths go to the mainline deployment unchanged", () => {
  assert.deepEqual(resolveRoute("/", manifest), { deployment: DEPLOYMENT, path: "/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/admin/users/", manifest), { deployment: DEPLOYMENT, path: "/admin/users/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/_next/static/chunks/app.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/_next/static/chunks/app.js",
    versionId: "2.37",
  });
});

test("the mainline id prefix is stripped because that deployment is built at the root", () => {
  assert.deepEqual(resolveRoute("/@2.37/admin/users/", manifest), { deployment: DEPLOYMENT, path: "/admin/users/", versionId: "2.37" });
  assert.deepEqual(resolveRoute("/@2.37", manifest), { deployment: DEPLOYMENT, path: "/", versionId: "2.37" });
});

test("other lines, tags, and main keep their prefix", () => {
  assert.deepEqual(resolveRoute("/@2.36/admin/", manifest), { deployment: DEPLOYMENT, path: "/@2.36/admin/", versionId: "2.36" });
  assert.deepEqual(resolveRoute("/@2.36.4/_next/static/x.js", manifest), {
    deployment: DEPLOYMENT,
    path: "/@2.36.4/_next/static/x.js",
    versionId: "2.36.4",
  });
  assert.deepEqual(resolveRoute("/@main/", manifest), { deployment: DEPLOYMENT, path: "/@main/", versionId: "main" });
});

test("unknown ids and a manifest without a mainline resolve to null", () => {
  assert.equal(resolveRoute("/@2.99/admin/", manifest), null);
  assert.equal(resolveRoute("/@/admin/", manifest), null);
  const noMainline = parseManifestItems({ ...fixtureItems, [MAINLINE_KEY]: undefined });
  assert.equal(resolveRoute("/admin/", noMainline), null);
  assert.deepEqual(resolveRoute("/@2.36/admin/", noMainline)?.versionId, "2.36");
});

test("a mainline that names a missing line resolves to null rather than a wrong deployment", () => {
  const dangling = parseManifestItems({ ...fixtureItems, [MAINLINE_KEY]: "2.40" });
  assert.equal(resolveRoute("/admin/", dangling), null);
});

test("percent-encoded ids are decoded before matching", () => {
  assert.equal(resolveRoute("/%402.36/admin/", manifest)?.versionId, "2.36");
});

test("a base path is stripped for matching and kept in the forwarded path", () => {
  const options = { basePath: "/beta-docs" };
  assert.deepEqual(resolveRoute("/beta-docs/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@2.36/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/@2.36/admin/",
    versionId: "2.36",
  });
  assert.deepEqual(resolveRoute("/beta-docs/@2.37/admin/", manifest, options), {
    deployment: DEPLOYMENT,
    path: "/beta-docs/admin/",
    versionId: "2.37",
  });
  assert.deepEqual(resolveRoute("/beta-docs", manifest, options)?.path, "/beta-docs/");
  assert.equal(resolveRoute("/admin/", manifest, options), null);
  assert.equal(resolveRoute("/beta-docsx/admin/", manifest, options), null);
});

test("normalizeRouterBasePath accepts empty and single-segment paths only", () => {
  assert.equal(normalizeRouterBasePath(undefined), "");
  assert.equal(normalizeRouterBasePath(""), "");
  assert.equal(normalizeRouterBasePath("/beta-docs"), "/beta-docs");
  assert.equal(normalizeRouterBasePath("/beta-docs/"), "/beta-docs");
  assert.throws(() => normalizeRouterBasePath("beta-docs"), /leading slash/);
  assert.throws(() => normalizeRouterBasePath("/a//b"), /empty segment/);
  assert.throws(() => normalizeRouterBasePath("/a?x"), /query/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `Cannot find module './route.js'`.

- [ ] **Step 3: Implement**

`packages/docs-manifest/src/route.ts`:

```ts
import type { Manifest } from "./items.js";

export const VERSION_SIGIL = "@";

export interface RouteTarget {
  /** The https origin of the version deployment to proxy to. */
  deployment: string;
  /** The path to request on that deployment, base path included. */
  path: string;
  /** The version id that matched: a line, a tag, or `main`. */
  versionId: string;
}

/**
 * Validate the router's base path (for example `/beta-docs`): empty, or a
 * leading slash followed by non-empty segments with no trailing slash, query,
 * or fragment. Throws on anything else so a misconfigured deployment fails at
 * startup instead of routing every request to null.
 */
export function normalizeRouterBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath === "") return "";
  if (!basePath.startsWith("/")) throw new Error(`router base path needs a leading slash: ${basePath}`);
  if (/[?#]/.test(basePath)) throw new Error(`router base path cannot carry a query or fragment: ${basePath}`);
  const trimmed = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  if (trimmed.slice(1).split("/").some((segment) => segment === "")) {
    throw new Error(`router base path has an empty segment: ${basePath}`);
  }
  return trimmed;
}

function stripBasePath(pathname: string, basePath: string): string | null {
  if (basePath === "") return pathname;
  if (pathname === basePath) return "/";
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function resolveRoute(
  pathname: string,
  manifest: Manifest,
  options: { basePath?: string } = {},
): RouteTarget | null {
  const basePath = normalizeRouterBasePath(options.basePath);
  const relative = stripBasePath(pathname, basePath);
  if (relative === null) return null;

  const mainlineLine = manifest.mainline ? manifest.lines.get(manifest.mainline) : undefined;

  const firstSlash = relative.indexOf("/", 1);
  const firstSegment = decodeSegment(firstSlash === -1 ? relative.slice(1) : relative.slice(1, firstSlash));
  if (firstSegment === null) return null;

  if (!firstSegment.startsWith(VERSION_SIGIL)) {
    if (!mainlineLine) return null;
    return { deployment: mainlineLine.deployment, path: `${basePath}${relative}`, versionId: mainlineLine.id };
  }

  const id = firstSegment.slice(VERSION_SIGIL.length);
  if (id === "") return null;
  const rest = firstSlash === -1 ? "/" : relative.slice(firstSlash);

  if (mainlineLine && id === mainlineLine.id) {
    return { deployment: mainlineLine.deployment, path: `${basePath}${rest}`, versionId: id };
  }
  const line = manifest.lines.get(id);
  if (line) return { deployment: line.deployment, path: `${basePath}${relative}`, versionId: id };
  const tag = manifest.tags.get(id);
  if (tag) return { deployment: tag.deployment, path: `${basePath}${relative}`, versionId: id };
  if (manifest.dev && id === manifest.dev.id) {
    return { deployment: manifest.dev.deployment, path: `${basePath}${relative}`, versionId: id };
  }
  return null;
}
```

Add to `src/index.ts`:

```ts
export * from "./route.js";
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint`
Expected: all pass (21 tests), clean.

- [ ] **Step 5: Commit**

```bash
git add packages/docs-manifest
git commit -m "feat(docs-manifest): resolve request paths to version deployments

Assisted-by: AI"
```

---

### Task 4: Cached manifest reader and the Global Config write client

**Files:**
- Create: `packages/docs-manifest/src/reader.ts`, `packages/docs-manifest/src/write.ts`
- Modify: `packages/docs-manifest/src/index.ts`
- Test: `packages/docs-manifest/src/reader.test.ts`, `packages/docs-manifest/src/write.test.ts`

**Interfaces:**
- Consumes: `parseManifestItems`, `MANIFEST_KEY_PATTERN`, `Manifest` from Task 1.
- Produces:
  - `createManifestReader(options: ManifestReaderOptions): ManifestReader` where `ManifestReaderOptions { getAll: () => Promise<Record<string, unknown>>; ttlMs?: number; now?: () => number; onError?: (error: unknown) => void }` and `ManifestReader { read(): Promise<ManifestSnapshot> }`, `ManifestSnapshot { manifest: Manifest; fetchedAt: number }`.
  - `buildItemsPatch(writes: ManifestWrite[]): ItemsPatch` with `ManifestWrite { key: string; value: unknown }` and `ItemsPatch { items: { operation: "upsert"; key: string; value: unknown }[] }`.
  - `GlobalConfigTarget { configId: string; teamId: string; token: string; fetch?: typeof fetch }`.
  - `writeManifestItems(target: GlobalConfigTarget, writes: ManifestWrite[]): Promise<void>`.
  - `readManifestItems(target: GlobalConfigTarget): Promise<Record<string, unknown>>`.
  - `createGlobalConfig(target: Omit<GlobalConfigTarget, "configId"> & { slug: string }): Promise<{ id: string; slug: string }>`.
  - `GlobalConfigError` (carries `status`).

- [ ] **Step 1: Write the failing tests**

`packages/docs-manifest/src/reader.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { createManifestReader } from "./reader.js";

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

test("fetches once, then serves the cached manifest until the ttl passes", async () => {
  const time = clock();
  let calls = 0;
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      return fixtureItems;
    },
    ttlMs: 60_000,
    now: time.now,
  });
  const first = await reader.read();
  assert.equal(first.manifest.mainline, "2.37");
  assert.equal(first.fetchedAt, 1_000_000);
  time.advance(59_999);
  const second = await reader.read();
  assert.equal(calls, 1);
  assert.equal(second.fetchedAt, 1_000_000);
  time.advance(1);
  await reader.read();
  assert.equal(calls, 2);
});

test("concurrent reads share one in-flight fetch", async () => {
  let calls = 0;
  const reader = createManifestReader({
    getAll: async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return fixtureItems;
    },
  });
  await Promise.all([reader.read(), reader.read(), reader.read()]);
  assert.equal(calls, 1);
});

test("serves the last good manifest when a refresh fails, and reports the error", async () => {
  const time = clock();
  let fail = false;
  const errors: unknown[] = [];
  const reader = createManifestReader({
    getAll: async () => {
      if (fail) throw new Error("network down");
      return fixtureItems;
    },
    ttlMs: 60_000,
    now: time.now,
    onError: (error) => errors.push(error),
  });
  const first = await reader.read();
  fail = true;
  time.advance(60_000);
  const stale = await reader.read();
  assert.equal(stale.manifest, first.manifest);
  assert.equal(stale.fetchedAt, first.fetchedAt);
  assert.equal(errors.length, 1);
});

test("throws when the very first fetch fails or returns unparsable items", async () => {
  const failing = createManifestReader({ getAll: async () => { throw new Error("boom"); } });
  await assert.rejects(failing.read(), /boom/);
  const unparsable = createManifestReader({ getAll: async () => ({ mainline: "nope" }) });
  await assert.rejects(unparsable.read(), /mainline/);
});
```

`packages/docs-manifest/src/write.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineKey } from "./items.js";
import { GlobalConfigError, buildItemsPatch, createGlobalConfig, readManifestItems, writeManifestItems } from "./write.js";

type Call = { url: string; init: RequestInit };

function fakeFetch(response: { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

const target = { configId: "ecfg_123", teamId: "team_abc", token: "tok_secret" };

test("buildItemsPatch upserts every write and rejects illegal or duplicate keys", () => {
  const patch = buildItemsPatch([
    { key: lineKey("2.37"), value: { id: "2.37" } },
    { key: "mainline", value: "2.37" },
  ]);
  assert.deepEqual(patch, {
    items: [
      { operation: "upsert", key: "line_2-37", value: { id: "2.37" } },
      { operation: "upsert", key: "mainline", value: "2.37" },
    ],
  });
  assert.throws(() => buildItemsPatch([{ key: "line:2.37", value: 1 }]), /illegal key/);
  assert.throws(() => buildItemsPatch([{ key: "a", value: 1 }, { key: "a", value: 2 }]), /duplicate key/);
  assert.throws(() => buildItemsPatch([]), /at least one/);
});

test("writeManifestItems sends one PATCH with the bearer token and team id", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
  await writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "mainline", value: "2.37" }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.vercel.com/v1/global-config/ecfg_123/items?teamId=team_abc");
  assert.equal(calls[0].init.method, "PATCH");
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get("authorization"), "Bearer tok_secret");
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    items: [{ operation: "upsert", key: "mainline", value: "2.37" }],
  });
});

test("a failed write surfaces the API error without the token", async () => {
  const { fetchImpl } = fakeFetch({ status: 403, body: { error: { code: "forbidden", message: "nope" } } });
  await assert.rejects(
    writeManifestItems({ ...target, fetch: fetchImpl }, [{ key: "mainline", value: "2.37" }]),
    (error: unknown) =>
      error instanceof GlobalConfigError &&
      error.status === 403 &&
      /forbidden/.test(error.message) &&
      !error.message.includes("tok_secret"),
  );
});

test("readManifestItems GETs the items endpoint", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { mainline: "2.37" } });
  const items = await readManifestItems({ ...target, fetch: fetchImpl });
  assert.deepEqual(items, { mainline: "2.37" });
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].url, "https://api.vercel.com/v1/global-config/ecfg_123/items?teamId=team_abc");
});

test("createGlobalConfig POSTs the slug and returns the new id", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { id: "ecfg_new", slug: "docs-versions", itemCount: 0 } });
  const created = await createGlobalConfig({ teamId: "team_abc", token: "tok_secret", slug: "docs-versions", fetch: fetchImpl });
  assert.deepEqual(created, { id: "ecfg_new", slug: "docs-versions" });
  assert.equal(calls[0].url, "https://api.vercel.com/v1/global-config?teamId=team_abc");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { slug: "docs-versions" });
  await assert.rejects(
    createGlobalConfig({ teamId: "t", token: "x", slug: "bad slug!", fetch: fetchImpl }),
    /slug/,
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `Cannot find module './reader.js'` and `'./write.js'`.

- [ ] **Step 3: Implement the reader**

`packages/docs-manifest/src/reader.ts`:

```ts
import { type Manifest, parseManifestItems } from "./items.js";

export interface ManifestSnapshot {
  manifest: Manifest;
  /** Milliseconds since the epoch when the store was last fetched successfully. */
  fetchedAt: number;
}

export interface ManifestReaderOptions {
  /** One call returns every item; `client.getAll()` from `@vercel/global-config` fits. */
  getAll: () => Promise<Record<string, unknown>>;
  /** Refresh interval; defaults to 60 seconds. */
  ttlMs?: number;
  now?: () => number;
  /** Called when a refresh fails while a previous snapshot is still served. */
  onError?: (error: unknown) => void;
}

export interface ManifestReader {
  read(): Promise<ManifestSnapshot>;
}

/**
 * A per-isolate cache over the store. The first read fetches; later reads
 * within the ttl return the cached snapshot; after the ttl one fetch refreshes
 * it, shared by every concurrent caller. A failed refresh keeps serving the
 * last good snapshot so a store outage degrades to stale routing, never to a
 * site-wide 404; only a failure before any snapshot exists propagates.
 */
export function createManifestReader(options: ManifestReaderOptions): ManifestReader {
  const ttlMs = options.ttlMs ?? 60_000;
  const now = options.now ?? Date.now;
  let snapshot: ManifestSnapshot | undefined;
  let inFlight: Promise<ManifestSnapshot> | undefined;

  async function refresh(): Promise<ManifestSnapshot> {
    const items = await options.getAll();
    const fresh = { manifest: parseManifestItems(items), fetchedAt: now() };
    snapshot = fresh;
    return fresh;
  }

  return {
    async read() {
      if (snapshot && now() - snapshot.fetchedAt < ttlMs) return snapshot;
      if (!inFlight) {
        inFlight = refresh().finally(() => {
          inFlight = undefined;
        });
      }
      try {
        return await inFlight;
      } catch (error) {
        if (!snapshot) throw error;
        options.onError?.(error);
        return snapshot;
      }
    },
  };
}
```

- [ ] **Step 4: Implement the write client**

`packages/docs-manifest/src/write.ts`:

```ts
import { MANIFEST_KEY_PATTERN } from "./items.js";

const API_ROOT = "https://api.vercel.com/v1/global-config";
const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export interface ManifestWrite {
  key: string;
  value: unknown;
}

export interface ItemsPatch {
  items: { operation: "upsert"; key: string; value: unknown }[];
}

export interface GlobalConfigTarget {
  configId: string;
  teamId: string;
  /** A Vercel REST API token whose only job is writing this store. */
  token: string;
  fetch?: typeof fetch;
}

export class GlobalConfigError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GlobalConfigError";
    this.status = status;
  }
}

/**
 * One publish is one PATCH: every item it touches goes in a single `items`
 * array, applied atomically by the API. Keys are validated here so an illegal
 * key fails before the request rather than failing the whole batch remotely.
 */
export function buildItemsPatch(writes: ManifestWrite[]): ItemsPatch {
  if (writes.length === 0) throw new Error("a patch needs at least one write");
  const seen = new Set<string>();
  return {
    items: writes.map(({ key, value }) => {
      if (!MANIFEST_KEY_PATTERN.test(key)) throw new Error(`illegal key ${JSON.stringify(key)}`);
      if (seen.has(key)) throw new Error(`duplicate key ${JSON.stringify(key)}`);
      seen.add(key);
      return { operation: "upsert" as const, key, value };
    }),
  };
}

async function request(target: { token: string; fetch?: typeof fetch }, url: string, init: RequestInit): Promise<unknown> {
  const fetchImpl = target.fetch ?? fetch;
  const response = await fetchImpl(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${target.token}` },
  });
  const text = await response.text();
  if (!response.ok) {
    // The token never appears in the API's error body, and it is not echoed here.
    throw new GlobalConfigError(response.status, `Global Config request failed (${response.status}): ${text}`);
  }
  return text === "" ? undefined : JSON.parse(text);
}

export async function writeManifestItems(target: GlobalConfigTarget, writes: ManifestWrite[]): Promise<void> {
  const body = JSON.stringify(buildItemsPatch(writes));
  await request(target, `${API_ROOT}/${target.configId}/items?teamId=${encodeURIComponent(target.teamId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body,
  });
}

export async function readManifestItems(target: GlobalConfigTarget): Promise<Record<string, unknown>> {
  const items = await request(target, `${API_ROOT}/${target.configId}/items?teamId=${encodeURIComponent(target.teamId)}`, {
    method: "GET",
  });
  return (items ?? {}) as Record<string, unknown>;
}

export async function createGlobalConfig(
  target: Omit<GlobalConfigTarget, "configId"> & { slug: string },
): Promise<{ id: string; slug: string }> {
  if (!SLUG_PATTERN.test(target.slug)) throw new Error(`slug must match ${SLUG_PATTERN}: ${JSON.stringify(target.slug)}`);
  const created = (await request(target, `${API_ROOT}?teamId=${encodeURIComponent(target.teamId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug: target.slug }),
  })) as { id: string; slug: string };
  return { id: created.id, slug: created.slug };
}
```

Add to `src/index.ts`:

```ts
export * from "./reader.js";
export * from "./write.js";
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint`
Expected: all pass (30 tests), clean.

- [ ] **Step 6: Commit**

```bash
git add packages/docs-manifest
git commit -m "feat(docs-manifest): cached reader with stale-on-error and the Global Config write client

Assisted-by: AI"
```

---

### Task 5: The `docs-manifest` CLI

**Files:**
- Create: `packages/docs-manifest/src/cli.ts`, `packages/docs-manifest/README.md`
- Test: `packages/docs-manifest/src/cli.test.ts`

**Interfaces:**
- Consumes: `createGlobalConfig`, `writeManifestItems`, `readManifestItems`, `parseManifestItems`, `assembleVersionsDocument` from Tasks 1, 2, and 4.
- Produces: `parseCliArgs(argv: string[]): CliCommand` and `runCli(command: CliCommand, deps: CliDeps): Promise<string>` (exported for tests), and the `dist/cli.js` binary run as `pnpm --filter @coder/docs-manifest manifest -- <command>`.

Commands:

| Command | Env | Effect |
| --- | --- | --- |
| `create --slug <slug>` | `VERCEL_TOKEN`, `VERCEL_TEAM_ID` | Creates the store; prints its id |
| `validate --file <items.json>` | none | Parses the file as a store; prints the `/versions.json` it would produce |
| `write --file <items.json>` | `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `DOCS_VERSIONS_GLOBAL_CONFIG_ID` | Validates, then upserts every key in the file in one PATCH |
| `show` | same three | Prints the store's items and the assembled document |

The items file is a JSON object keyed exactly as the store is (`line_2-37`, `tag_2-36-4`, `dev_main`, `mainline`, `support`).

- [ ] **Step 1: Write the failing tests**

`packages/docs-manifest/src/cli.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { parseCliArgs, runCli } from "./cli.js";

test("parses each command and its required flags", () => {
  assert.deepEqual(parseCliArgs(["create", "--slug", "docs-versions"]), { name: "create", slug: "docs-versions" });
  assert.deepEqual(parseCliArgs(["validate", "--file", "x.json"]), { name: "validate", file: "x.json" });
  assert.deepEqual(parseCliArgs(["write", "--file", "x.json"]), { name: "write", file: "x.json" });
  assert.deepEqual(parseCliArgs(["show"]), { name: "show" });
  assert.throws(() => parseCliArgs(["write"]), /--file/);
  assert.throws(() => parseCliArgs(["frobnicate"]), /unknown command/);
});

test("validate parses the file and prints the assembled document", async () => {
  const output = await runCli(
    { name: "validate", file: "items.json" },
    {
      env: {},
      readFile: async () => JSON.stringify(fixtureItems),
      now: () => new Date("2026-09-05T12:00:00Z"),
    },
  );
  const document = JSON.parse(output);
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.mainline, "2.37");
});

test("write requires the three environment variables and sends the file's keys", async () => {
  const sent: unknown[] = [];
  const deps = {
    env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
    readFile: async () => JSON.stringify({ mainline: "2.37" }),
    now: () => new Date(),
    writeItems: async (_target: unknown, writes: unknown[]) => {
      sent.push(...writes);
    },
  };
  const output = await runCli({ name: "write", file: "items.json" }, deps);
  assert.deepEqual(sent, [{ key: "mainline", value: "2.37" }]);
  assert.match(output, /1 item/);
  await assert.rejects(runCli({ name: "write", file: "items.json" }, { ...deps, env: {} }), /VERCEL_TOKEN/);
});

test("write refuses a file that does not parse as a manifest", async () => {
  await assert.rejects(
    runCli(
      { name: "write", file: "items.json" },
      {
        env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
        readFile: async () => JSON.stringify({ mainline: "v2.37" }),
        now: () => new Date(),
        writeItems: async () => {
          throw new Error("must not be called");
        },
      },
    ),
    /mainline/,
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `Cannot find module './cli.js'`.

- [ ] **Step 3: Implement the CLI**

`packages/docs-manifest/src/cli.ts`:

```ts
#!/usr/bin/env node
import { readFile as readFileFromDisk } from "node:fs/promises";
import { parseManifestItems } from "./items.js";
import { assembleVersionsDocument } from "./versions-document.js";
import {
  type GlobalConfigTarget,
  type ManifestWrite,
  createGlobalConfig,
  readManifestItems,
  writeManifestItems,
} from "./write.js";

export type CliCommand =
  | { name: "create"; slug: string }
  | { name: "validate"; file: string }
  | { name: "write"; file: string }
  | { name: "show" };

export interface CliDeps {
  env: Record<string, string | undefined>;
  readFile: (path: string) => Promise<string>;
  now: () => Date;
  writeItems?: (target: GlobalConfigTarget, writes: ManifestWrite[]) => Promise<void>;
  readItems?: (target: GlobalConfigTarget) => Promise<Record<string, unknown>>;
  createStore?: (target: Omit<GlobalConfigTarget, "configId"> & { slug: string }) => Promise<{ id: string; slug: string }>;
}

const USAGE = `usage:
  docs-manifest create --slug <slug>
  docs-manifest validate --file <items.json>
  docs-manifest write --file <items.json>
  docs-manifest show`;

function flag(argv: string[], name: string): string {
  const index = argv.indexOf(name);
  const value = argv[index + 1];
  if (index === -1 || value === undefined || value.startsWith("--")) throw new Error(`${name} is required\n${USAGE}`);
  return value;
}

export function parseCliArgs(argv: string[]): CliCommand {
  const [name, ...rest] = argv;
  switch (name) {
    case "create":
      return { name, slug: flag(rest, "--slug") };
    case "validate":
      return { name, file: flag(rest, "--file") };
    case "write":
      return { name, file: flag(rest, "--file") };
    case "show":
      return { name };
    default:
      throw new Error(`unknown command ${JSON.stringify(name)}\n${USAGE}`);
  }
}

function required(env: CliDeps["env"], name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

function targetFrom(env: CliDeps["env"]): GlobalConfigTarget {
  return {
    token: required(env, "VERCEL_TOKEN"),
    teamId: required(env, "VERCEL_TEAM_ID"),
    configId: required(env, "DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  };
}

async function loadItems(deps: CliDeps, file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await deps.readFile(file));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} must be a JSON object keyed by store key`);
  }
  const items = parsed as Record<string, unknown>;
  parseManifestItems(items); // throws ManifestParseError naming the bad key
  return items;
}

export async function runCli(command: CliCommand, deps: CliDeps): Promise<string> {
  switch (command.name) {
    case "create": {
      const created = await (deps.createStore ?? createGlobalConfig)({
        token: required(deps.env, "VERCEL_TOKEN"),
        teamId: required(deps.env, "VERCEL_TEAM_ID"),
        slug: command.slug,
      });
      return `created Global Config ${created.slug} with id ${created.id}\nset DOCS_VERSIONS_GLOBAL_CONFIG_ID=${created.id}`;
    }
    case "validate": {
      const items = await loadItems(deps, command.file);
      return JSON.stringify(assembleVersionsDocument(parseManifestItems(items), deps.now()), null, 2);
    }
    case "write": {
      const target = targetFrom(deps.env);
      const items = await loadItems(deps, command.file);
      const writes = Object.entries(items).map(([key, value]) => ({ key, value }));
      await (deps.writeItems ?? writeManifestItems)(target, writes);
      return `wrote ${writes.length} item${writes.length === 1 ? "" : "s"} in one request`;
    }
    case "show": {
      const target = targetFrom(deps.env);
      const items = await (deps.readItems ?? readManifestItems)(target);
      const manifest = parseManifestItems(items);
      return JSON.stringify({ items, versions: assembleVersionsDocument(manifest, deps.now()) }, null, 2);
    }
  }
}

const invokedDirectly = process.argv[1]?.endsWith("cli.js") || process.argv[1]?.endsWith("cli.ts");
if (invokedDirectly) {
  runCli(parseCliArgs(process.argv.slice(2)), { env: process.env, readFile: (path) => readFileFromDisk(path, "utf8"), now: () => new Date() })
    .then((output) => {
      process.stdout.write(`${output}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
```

`packages/docs-manifest/README.md`:

```markdown
# @coder/docs-manifest

The version manifest for the per-version docs platform.
It owns the Global Config item schemas, the `/versions.json` document with its derived fields, request routing from a path to a version deployment, a cached reader, and the write client the publisher uses.

## Store layout

One Global Config item per version, keyed with hyphens because store keys allow only letters, digits, `_`, and `-`.

| Key | Value |
| --- | --- |
| `line_<X-Y>` | `{ id, label, ref, sha, deployment, publishedAt }` |
| `tag_<X-Y-Z>` | `{ id, line, ref, sha, deployment, publishedAt, releasedAt?, releaseUrl? }` |
| `dev_main` | `{ id: "main", ref: "main", sha, deployment, publishedAt }` |
| `mainline` | `"<X.Y>"`, the line served at the root |
| `support` | `{ "<X.Y>": "mainline" \| "stable" \| "security" \| "esr" }` |

The item's `id` is authoritative; `lineKey()` and `tagKey()` derive the key from it.
Items are parsed as loose objects so a reader built this year keeps reading items that gain fields later.

## `/versions.json`

`assembleVersionsDocument(manifest, generatedAt)` derives `support` (`supported` when the line is in the matrix, `development` when it has no tags, otherwise `unsupported`), `hotfixes` (highest patch, or `null`), newest-first `tags`, and `root`.
Deployment URLs never appear in the document.

## Routing

`resolveRoute(pathname, manifest, { basePath })` maps a request to `{ deployment, path, versionId }`.
A path under `/@<id>/` goes to that version; the mainline id's prefix is stripped because that deployment is built at the root; any other path, including `/_next/*`, goes to the mainline deployment; unknown ids resolve to `null`.
A configured base path is stripped for matching and kept in the forwarded path.

## CLI

```
pnpm --filter @coder/docs-manifest build
pnpm --filter @coder/docs-manifest manifest -- create --slug docs-versions
pnpm --filter @coder/docs-manifest manifest -- validate --file items.json
pnpm --filter @coder/docs-manifest manifest -- write --file items.json
pnpm --filter @coder/docs-manifest manifest -- show
```

`create`, `write`, and `show` read `VERCEL_TOKEN` and `VERCEL_TEAM_ID`; `write` and `show` also read `DOCS_VERSIONS_GLOBAL_CONFIG_ID`.
`write` validates the whole file first and sends every key in one PATCH, so a partial write is impossible.
```

- [ ] **Step 4: Run the tests and build**

Run: `pnpm --filter @coder/docs-manifest test && pnpm --filter @coder/docs-manifest build && pnpm --filter @coder/docs-manifest typecheck && pnpm --filter @coder/docs-manifest lint`
Expected: all pass (34 tests); `dist/cli.js` exists; `node packages/docs-manifest/dist/cli.js validate --file /dev/stdin <<< '{}'` prints an empty document.

- [ ] **Step 5: Commit**

```bash
git add packages/docs-manifest
git commit -m "feat(docs-manifest): CLI to create, validate, write, and show the store

Assisted-by: AI"
```

---

### Task 6: The router app

**Files:**
- Modify: `pnpm-workspace.yaml` (catalog entry `"@vercel/global-config": 1.5.1`)
- Create: `apps/router/package.json`, `apps/router/tsconfig.json`, `apps/router/next.config.ts`, `apps/router/vercel.json`
- Create: `apps/router/lib/manifest.ts`, `apps/router/lib/rewrite.ts`, `apps/router/lib/versions-handler.ts`
- Create: `apps/router/proxy.ts`, `apps/router/app/layout.tsx`, `apps/router/app/page.tsx`, `apps/router/app/not-found.tsx`, `apps/router/app/versions.json/route.ts`
- Test: `apps/router/lib/rewrite.test.ts`, `apps/router/lib/versions-handler.test.ts`, `apps/router/proxy.test.ts`

**Interfaces:**
- Consumes: `createManifestReader`, `resolveRoute`, `assembleVersionsDocument`, `normalizeRouterBasePath`, types `Manifest`, `ManifestReader`, `ManifestSnapshot` from `@coder/docs-manifest`; `createClient` from `@vercel/global-config`; `NextRequest`, `NextResponse` from `next/server`; `isRewrite`, `getRewrittenUrl` from `next/experimental/testing/server`.
- Produces: `planRewrite(url: URL, manifest: Manifest, options: { basePath?: string; bypassSecret?: string }): RewritePlan | null` with `RewritePlan { destination: URL; headers: Headers }`; `forwardedRequestHeaders(incoming: Headers): Headers`; `createVersionsHandler(getReader: () => ManifestReader): (request: Request) => Promise<Response>`; `getManifestReader(): ManifestReader` and `setManifestReaderForTests(reader: ManifestReader | undefined)`.

Environment variables the router reads at runtime:

| Variable | Meaning |
| --- | --- |
| `DOCS_VERSIONS_GLOBAL_CONFIG` | The store's connection string (`https://global-config.vercel.com/<id>?token=<read token>`) |
| `ARCHIVE_PROTECTION_BYPASS_SECRET` | The archive project's Protection Bypass for Automation secret; sent as `x-vercel-protection-bypass` on every rewrite |
| `ROUTER_BASE_PATH` | Optional, for example `/beta-docs` |

- [ ] **Step 1: Add the catalog entry and scaffold the app**

Append to the `catalog:` block of `pnpm-workspace.yaml`:

```yaml
  "@vercel/global-config": 1.5.1
```

`apps/router/package.json`:

```json
{
  "name": "@coder/docs-router",
  "version": "0.0.0",
  "private": true,
  "description": "The docs router: proxies each request to the version deployment the manifest names and serves /versions.json.",
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "node --import tsx --test \"lib/**/*.test.ts\" \"*.test.ts\"",
    "lint": "biome lint ."
  },
  "dependencies": {
    "@coder/docs-manifest": "workspace:*",
    "@vercel/global-config": "catalog:",
    "next": "catalog:",
    "react": "catalog:",
    "react-dom": "catalog:"
  },
  "devDependencies": {
    "@types/react": "catalog:",
    "@types/react-dom": "catalog:",
    "typescript": "catalog:"
  }
}
```

Copy `@types/node` and `tsx` entries into `devDependencies` from `apps/docs/package.json` with the same version specifiers, and copy `apps/docs/tsconfig.json` to `apps/router/tsconfig.json`, changing its `include` to `["next-env.d.ts", "**/*.ts", "**/*.tsx"]` and `exclude` to `["node_modules", ".next"]`.

`apps/router/next.config.ts`:

```ts
import type { NextConfig } from "next";

const config: NextConfig = {
  // The version deployments own trailing-slash handling for their pages; the
  // router forwards paths exactly as they arrive.
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
};

export default config;
```

`apps/router/vercel.json` (mirror the `installCommand`, `ignoreCommand`, and header shape of `apps/docs/vercel.json`; the router's Root Directory in the Vercel project is `apps/router`):

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "nextjs",
  "installCommand": "pnpm install --frozen-lockfile",
  "buildCommand": "pnpm turbo run build --filter=@coder/docs-router",
  "ignoreCommand": "git diff --quiet HEAD^ HEAD -- ../../apps/router ../../packages/docs-manifest ../../packages/docs-config ../../pnpm-lock.yaml ../../turbo.json",
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
      ]
    }
  ]
}
```

Run `pnpm install` so the lockfile picks up the new workspace package and the catalog entry.

- [ ] **Step 2: Write the failing tests**

`apps/router/lib/rewrite.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineKey, parseManifestItems } from "@coder/docs-manifest";
import { forwardedRequestHeaders, planRewrite } from "./rewrite.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  mainline: "2.37",
});

test("plans a rewrite to the version deployment, keeping the query string", () => {
  const plan = planRewrite(new URL("https://docs.example/admin/users/?q=1"), manifest, { bypassSecret: "s3cret" });
  assert.equal(plan?.destination.href, `${DEPLOYMENT}/admin/users/?q=1`);
  assert.equal(plan?.headers.get("x-vercel-protection-bypass"), "s3cret");
});

test("omits the bypass header when no secret is configured", () => {
  const plan = planRewrite(new URL("https://docs.example/admin/"), manifest, {});
  assert.equal(plan?.headers.has("x-vercel-protection-bypass"), false);
});

test("returns null for unknown versions so the router falls through to its 404", () => {
  assert.equal(planRewrite(new URL("https://docs.example/@9.9/admin/"), manifest, {}), null);
});

test("forwards only safe request headers", () => {
  const incoming = new Headers({
    accept: "text/html",
    "accept-language": "en",
    cookie: "session=abc",
    authorization: "Bearer x",
    "x-forwarded-for": "1.2.3.4",
    "if-none-match": '"etag"',
    "user-agent": "test",
  });
  const forwarded = forwardedRequestHeaders(incoming);
  assert.equal(forwarded.get("accept"), "text/html");
  assert.equal(forwarded.get("accept-language"), "en");
  assert.equal(forwarded.get("if-none-match"), '"etag"');
  assert.equal(forwarded.get("user-agent"), "test");
  assert.equal(forwarded.has("cookie"), false);
  assert.equal(forwarded.has("authorization"), false);
  assert.equal(forwarded.has("x-forwarded-for"), false);
});
```

`apps/router/lib/versions-handler.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
import { createVersionsHandler } from "./versions-handler.js";

const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: "https://coder-docs-versions-abc123-codercom.vercel.app",
    publishedAt: "2026-09-04T10:15:00Z",
  },
  mainline: "2.37",
});
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.parse("2026-09-05T12:00:00Z") }) };
const handler = createVersionsHandler(() => reader);

test("serves the document with the required headers", async () => {
  const response = await handler(new Request("https://docs.example/versions.json"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "public, max-age=60");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{32}"$/);
  const body = await response.json();
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.generatedAt, "2026-09-05T12:00:00.000Z");
  assert.equal(JSON.stringify(body).includes("vercel.app"), false);
});

test("the ETag is stable across requests for the same snapshot and honours If-None-Match", async () => {
  const first = await handler(new Request("https://docs.example/versions.json"));
  const etag = first.headers.get("etag") ?? "";
  const second = await handler(new Request("https://docs.example/versions.json"));
  assert.equal(second.headers.get("etag"), etag);
  const conditional = await handler(new Request("https://docs.example/versions.json", { headers: { "if-none-match": etag } }));
  assert.equal(conditional.status, 304);
  assert.equal(conditional.headers.get("etag"), etag);
  assert.equal(conditional.headers.get("cache-control"), "public, max-age=60");
});

test("a reader failure before any snapshot yields a 503 with no cache", async () => {
  const failing = createVersionsHandler(() => ({ read: async () => { throw new Error("store down"); } }));
  const response = await failing(new Request("https://docs.example/versions.json"));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
```

`apps/router/proxy.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestReader, lineKey, parseManifestItems } from "@coder/docs-manifest";
import { getRewrittenUrl, isRewrite, unstable_doesProxyMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { setManifestReaderForTests } from "./lib/manifest.js";
import { config, proxy } from "./proxy.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  [lineKey("2.36")]: {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:16:00Z",
  },
  mainline: "2.37",
});
const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };

test("the matcher covers documents and assets but not the router's own routes", () => {
  const matches = (url: string) => unstable_doesProxyMatch({ config, nextConfig: {}, url });
  assert.equal(matches("/admin/users/"), true);
  assert.equal(matches("/@2.36/admin/"), true);
  assert.equal(matches("/_next/static/chunks/app.js"), true);
  assert.equal(matches("/@2.36/_next/static/chunks/app.js"), true);
  assert.equal(matches("/versions.json"), false);
  assert.equal(matches("/favicon.ico"), false);
});

test("rewrites a versioned path to its deployment with the bypass header", async () => {
  setManifestReaderForTests(reader);
  process.env.ARCHIVE_PROTECTION_BYPASS_SECRET = "s3cret";
  try {
    const response = await proxy(new NextRequest("https://docs.example/@2.36/admin/"));
    assert.equal(isRewrite(response), true);
    assert.equal(getRewrittenUrl(response), `${DEPLOYMENT}/@2.36/admin/`);
    assert.equal(response.headers.get("x-middleware-request-x-vercel-protection-bypass"), "s3cret");
  } finally {
    setManifestReaderForTests(undefined);
    delete process.env.ARCHIVE_PROTECTION_BYPASS_SECRET;
  }
});

test("rewrites root paths to the mainline deployment and unknown ids fall through", async () => {
  setManifestReaderForTests(reader);
  try {
    const root = await proxy(new NextRequest("https://docs.example/admin/"));
    assert.equal(getRewrittenUrl(root), `${DEPLOYMENT}/admin/`);
    const unknown = await proxy(new NextRequest("https://docs.example/@9.9/admin/"));
    assert.equal(isRewrite(unknown), false);
  } finally {
    setManifestReaderForTests(undefined);
  }
});
```

If the header assertion in the second test fails because Next stores forwarded request headers under a different internal name in 16.3.4, inspect `response.headers` in the failing run and assert on the header Next actually uses for `request.headers` overrides (it is prefixed `x-middleware-request-`); record the observed name in the test comment.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-router test`
Expected: FAIL with `Cannot find module './rewrite.js'` (and siblings).

- [ ] **Step 4: Implement the library modules**

`apps/router/lib/rewrite.ts`:

```ts
import { type Manifest, resolveRoute } from "@coder/docs-manifest";

export interface RewritePlan {
  destination: URL;
  /** Request headers to send upstream, allow-listed plus the bypass header. */
  headers: Headers;
}

const FORWARDED = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "if-none-match",
  "if-modified-since",
  "range",
  "user-agent",
]);

/**
 * Only an allow-list of request headers travels to the version deployment.
 * Cookies (the router's own Vercel Authentication session), authorization,
 * and `x-*` headers stay behind; the deployment serves static files and needs
 * none of them. Next propagates its own RSC headers on rewrites by itself.
 */
export function forwardedRequestHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (FORWARDED.has(name.toLowerCase())) headers.set(name, value);
  }
  return headers;
}

export function planRewrite(
  url: URL,
  manifest: Manifest,
  options: { basePath?: string; bypassSecret?: string },
): RewritePlan | null {
  const target = resolveRoute(url.pathname, manifest, { basePath: options.basePath });
  if (!target) return null;
  const destination = new URL(target.path, target.deployment);
  destination.search = url.search;
  const headers = new Headers();
  if (options.bypassSecret) headers.set("x-vercel-protection-bypass", options.bypassSecret);
  return { destination, headers };
}
```

`apps/router/lib/manifest.ts`:

```ts
import { type ManifestReader, createManifestReader } from "@coder/docs-manifest";
import { createClient } from "@vercel/global-config";

let reader: ManifestReader | undefined;
let override: ManifestReader | undefined;

/**
 * One reader per isolate, created on first use so `next build` (which
 * evaluates this module without the store's connection string) does not fail.
 */
export function getManifestReader(): ManifestReader {
  if (override) return override;
  if (!reader) {
    const connection = process.env.DOCS_VERSIONS_GLOBAL_CONFIG;
    if (!connection) throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG is not set");
    const client = createClient(connection);
    reader = createManifestReader({
      getAll: () => client.getAll<Record<string, unknown>>(),
      ttlMs: 60_000,
      onError: (error) => {
        console.error("docs-router: manifest refresh failed, serving the last good copy", error);
      },
    });
  }
  return reader;
}

/** Test seam: replace the reader (pass `undefined` to restore the real one). */
export function setManifestReaderForTests(replacement: ManifestReader | undefined): void {
  override = replacement;
}
```

`apps/router/lib/versions-handler.ts`:

```ts
import { createHash } from "node:crypto";
import { type ManifestReader, assembleVersionsDocument } from "@coder/docs-manifest";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
};

/**
 * `/versions.json`: the manifest assembled into the public document.
 * `generatedAt` is the snapshot's fetch time, not the request time, so the
 * ETag only changes when the manifest does and conditional requests get 304s.
 */
export function createVersionsHandler(getReader: () => ManifestReader): (request: Request) => Promise<Response> {
  return async (request) => {
    let snapshot: Awaited<ReturnType<ManifestReader["read"]>>;
    try {
      snapshot = await getReader().read();
    } catch (error) {
      console.error("docs-router: /versions.json has no manifest to serve", error);
      return new Response(JSON.stringify({ error: "manifest unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    const body = JSON.stringify(assembleVersionsDocument(snapshot.manifest, new Date(snapshot.fetchedAt)));
    const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { ...HEADERS, etag } });
    }
    return new Response(body, { status: 200, headers: { ...HEADERS, etag } });
  };
}
```

- [ ] **Step 5: Implement the proxy and the app files**

`apps/router/proxy.ts`:

```ts
import { normalizeRouterBasePath } from "@coder/docs-manifest";
import { type NextRequest, NextResponse } from "next/server";
import { getManifestReader } from "./lib/manifest.js";
import { forwardedRequestHeaders, planRewrite } from "./lib/rewrite.js";

const basePath = normalizeRouterBasePath(process.env.ROUTER_BASE_PATH);

/**
 * Every request except the router's own routes is proxied to the version
 * deployment the manifest names. A path with no `@<id>` segment, including
 * `/_next/*` asset requests, belongs to the mainline line, whose deployment is
 * built at the root; `/@<id>/...` belongs to that version. Unknown ids fall
 * through to the router's 404 page.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { manifest } = await getManifestReader().read();
  const plan = planRewrite(request.nextUrl, manifest, {
    basePath,
    bypassSecret: process.env.ARCHIVE_PROTECTION_BYPASS_SECRET,
  });
  if (!plan) return NextResponse.next();
  const headers = forwardedRequestHeaders(request.headers);
  for (const [name, value] of plan.headers) headers.set(name, value);
  return NextResponse.rewrite(plan.destination, { request: { headers } });
}

export const config = {
  matcher: ["/((?!versions\\.json$|favicon\\.ico$).*)"],
};
```

`apps/router/app/versions.json/route.ts`:

```ts
import { getManifestReader } from "../../lib/manifest.js";
import { createVersionsHandler } from "../../lib/versions-handler.js";

export const dynamic = "force-dynamic";

export const GET = createVersionsHandler(getManifestReader);
```

`apps/router/app/layout.tsx`:

```tsx
import type { ReactNode } from "react";

export const metadata = { title: "Coder docs", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: "4rem auto", maxWidth: "40rem", padding: "0 1rem" }}>
        {children}
      </body>
    </html>
  );
}
```

`apps/router/app/page.tsx` (reached only when the manifest has no mainline; otherwise the proxy rewrites `/` away before this renders):

```tsx
export default function Page() {
  return (
    <main>
      <h1>Coder docs</h1>
      <p>No mainline version is published yet.</p>
    </main>
  );
}
```

`apps/router/app/not-found.tsx`:

```tsx
export default function NotFound() {
  return (
    <main>
      <h1>Version not found</h1>
      <p>This version of the documentation is not published. The list of versions is at /versions.json.</p>
    </main>
  );
}
```

- [ ] **Step 6: Run the tests, typecheck, lint, and build**

Run: `pnpm --filter @coder/docs-router test && pnpm --filter @coder/docs-router typecheck && pnpm --filter @coder/docs-router lint && pnpm --filter @coder/docs-router build`
Expected: 10 tests pass; typecheck and lint clean; `next build` completes and reports a `ƒ Proxy` entry and the `/versions.json` route.

- [ ] **Step 7: Commit**

```bash
git add pnpm-workspace.yaml pnpm-lock.yaml apps/router
git commit -m "feat(router): proxy requests to version deployments and serve /versions.json

Assisted-by: AI"
```

---

### Task 7: Build wiring, smoke script, runbook, and documentation

**Files:**
- Modify: `turbo.json`
- Create: `apps/router/scripts/smoke.mjs`, `apps/router/README.md`
- Modify: `ARCHITECTURE.md`, `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`

**Interfaces:**
- Consumes: everything above; no new exports.

- [ ] **Step 1: Wire the router into Turbo**

In `turbo.json`, add a task beside the two app build tasks (the router has no `sync` dependency, so it is cacheable):

```json
"@coder/docs-router#build": {
  "dependsOn": ["^build"],
  "outputs": [".next/**", "!.next/cache/**"]
}
```

Run: `pnpm build && pnpm typecheck && pnpm lint && pnpm test`
Expected: the router and manifest packages appear in every run; all green.

- [ ] **Step 2: Write the smoke script**

`apps/router/scripts/smoke.mjs` (run by hand against a deployed router; not part of CI because it needs live infrastructure):

```js
#!/usr/bin/env node
// Smoke-test a deployed router: /versions.json, the root, one versioned path,
// and an unknown version. Usage:
//   ROUTER_URL=https://coder-docs-router-....vercel.app \
//   ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs
// ROUTER_BYPASS_SECRET is the router project's own Protection Bypass secret,
// needed while the router sits behind Deployment Protection.
const base = process.env.ROUTER_URL?.replace(/\/$/, "");
if (!base) throw new Error("ROUTER_URL is required");
const headers = process.env.ROUTER_BYPASS_SECRET ? { "x-vercel-protection-bypass": process.env.ROUTER_BYPASS_SECRET } : {};

let failures = 0;
function check(label, condition, detail = "") {
  console.log(`${condition ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures++;
}

const versions = await fetch(`${base}/versions.json`, { headers });
check("/versions.json is 200", versions.status === 200, String(versions.status));
check("cache-control", versions.headers.get("cache-control") === "public, max-age=60");
check("etag present", /^"[0-9a-f]{32}"$/.test(versions.headers.get("etag") ?? ""));
check("cors", versions.headers.get("access-control-allow-origin") === "*");
const document = await versions.json();
check("schemaVersion 1", document.schemaVersion === 1);
check("no deployment URLs leak", !JSON.stringify(document).includes("vercel.app"));

const root = await fetch(`${base}/`, { headers, redirect: "manual" });
check("root is 200 html", root.status === 200 && (root.headers.get("content-type") ?? "").includes("text/html"), String(root.status));

const other = document.lines.find((line) => !line.root);
if (other) {
  const versioned = await fetch(`${base}/@${other.id}/`, { headers, redirect: "manual" });
  check(`/@${other.id}/ is 200`, versioned.status === 200, String(versioned.status));
} else {
  console.log("skip versioned path (only the mainline is published)");
}

const unknown = await fetch(`${base}/@0.0/`, { headers });
check("unknown version is 404", unknown.status === 404, String(unknown.status));

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exitCode = 1;
}
```

Run: `node --check apps/router/scripts/smoke.mjs` (syntax only; the live run happens in the runbook).

- [ ] **Step 3: Write the router README with the runbook**

`apps/router/README.md`:

```markdown
# @coder/docs-router

The router is the one production deployment readers reach.
Its `proxy.ts` reads the version manifest from Global Config and rewrites every request to the version deployment the manifest names; `/versions.json` publishes the manifest without deployment URLs.
It has no pages of its own beyond a 404 and a placeholder root shown only when no mainline is published.

## Routing rules

- `/@<id>/...` goes to that line, tag, or `main`, path unchanged.
- `/@<mainline id>/...` goes to the mainline deployment with the prefix stripped, because that deployment is built at the root.
- Any other path, including `/_next/*` and images, goes to the mainline deployment.
- Unknown ids fall through to the 404 page.
- `ROUTER_BASE_PATH` (for example `/beta-docs`) is stripped before matching and kept in the forwarded path.

Assets are routed, not excluded: a page from version 2.36 loads chunks that exist only in 2.36's deployment, so every non-mainline version build sets `assetPrefix` to `/@<id>`.

## Environment

| Variable | Purpose |
| --- | --- |
| `DOCS_VERSIONS_GLOBAL_CONFIG` | Connection string of the `docs-versions` store, created when the store is connected to this project |
| `ARCHIVE_PROTECTION_BYPASS_SECRET` | The archive project's Protection Bypass for Automation secret, sent as `x-vercel-protection-bypass` on every rewrite |
| `ROUTER_BASE_PATH` | Optional base path |

The manifest is fetched once per isolate per 60 seconds with one `getAll()`; a failed refresh keeps serving the last good copy.

## Standing it up

1. Create the store: `VERCEL_TOKEN=... VERCEL_TEAM_ID=team_tGkWfhEGGelkkqUUm9nXq17r pnpm --filter @coder/docs-manifest manifest -- create --slug docs-versions`.
   Record the printed id as `DOCS_VERSIONS_GLOBAL_CONFIG_ID`.
2. In the Vercel dashboard, create the project `coder-docs-router` from this repository with Root Directory `apps/router` and the Next.js preset.
   Turn on Deployment Protection (Vercel Authentication) for all deployments.
   Under Storage, connect the `docs-versions` store to the project and name the environment variable `DOCS_VERSIONS_GLOBAL_CONFIG`.
3. Leave `ARCHIVE_PROTECTION_BYPASS_SECRET` unset until the archive project exists; for the smoke test below the seeded deployments are the stitched production site, which the router can reach without it.
4. Seed the store so the router can be exercised before any version is published: write an items file whose every `deployment` is the current stitched production deployment URL (from `vercel ls coder-docs --prod`), with one `line_*` per version in `apps/docs/lib/versions.ts`, `mainline` set to the latest, and `support` from the channels.
   The stitched deployment already serves every version under `/@<id>/`, so each route resolves correctly.
   Then `pnpm --filter @coder/docs-manifest manifest -- validate --file items.json` and `... write --file items.json`.
5. Deploy the router (push to `main`, or `vercel deploy` from `apps/router`) and run the smoke test with the router's own bypass secret: `ROUTER_URL=... ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs`.
6. Confirm the archive-side setting now rather than later: on the `coder-docs-versions` project once S2 creates it, Settings → Deployment Retention must read Unlimited for every class and no team policy may override it.
   Version deployments are the production content; the router is what makes them one site.

Cutover (later, not S1): point the coder.com reverse proxy at this project's domain instead of `coder-docs`; rollback is pointing it back.
```

- [ ] **Step 4: Update ARCHITECTURE.md**

In the `## Package graph` table add a row for `@coder/docs-manifest` ("Version manifest: Global Config item schemas, `/versions.json` assembly, request routing, write client") and note it depends on `docs-config` only.
In `### Public docs site`, append a paragraph:

```markdown
The per-version publishing platform (spec in `docs/superpowers/specs/`) replaces the stitched deployment with one deployment per version behind a router.
`apps/router` is that router: a Next.js proxy that reads the manifest from Global Config through `@coder/docs-manifest`, rewrites each request to the version deployment it names (assets included, so version builds carry their own `/@<id>` asset prefix), and serves `/versions.json`.
It deploys to its own protected project beside the stitched site until cutover, when the coder.com reverse proxy switches targets.
```

- [ ] **Step 5: Record the corrections in the spec**

In `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`:

- Section 1 table: change the keys to `line_<X-Y>`, `tag_<X-Y-Z>`, `dev_main`, `mainline`, `support`, and add one sentence after the table: "Store keys allow only letters, digits, `_`, and `-`, so dots in ids become hyphens; the item's `id` field is authoritative."
- Section 1, "Storage, limits, and read cost": replace "The middleware matcher excludes static assets (`/_next/*`, images, favicons), so only document requests reach the resolver at all." with "The router matches every path except its own `/versions.json` and favicon: asset requests must reach the same deployment as the page that references them, so non-mainline version builds set `assetPrefix` to `/@<id>` and unprefixed asset requests go to the mainline deployment."
- Section 2, first sentence: replace "The existing Vercel project `coder-docs` becomes the router and shell" with "A new Vercel project, `coder-docs-router`, is the router and shell; the stitched `coder-docs` project stays live until cutover, which is a change of the coder.com reverse-proxy target."
- Section 2: add a bullet "`/_next/*` and other unprefixed asset paths go to the mainline deployment; `/@<id>/_next/*` goes to that version." and a bullet "An optional base path (`/beta-docs` for the beta) is stripped before matching and forwarded unchanged."
- Section 1, `/versions.json` paragraph: add "`generatedAt` is the time the router last fetched the manifest, so the ETag changes only when the manifest does."
- Section 3, build mode: add "Every non-mainline build sets Next's `assetPrefix` to `/@<id>`; the mainline build keeps the default."

One sentence per line throughout.

- [ ] **Step 6: Final verification and commit**

Run: `pnpm build && pnpm typecheck && pnpm lint && pnpm test && git grep -n -E "DOCS-[0-9]+" -- apps/router packages/docs-manifest docs/superpowers/plans/2026-09-03-per-version-s1-manifest-router.md`
Expected: all green; the grep prints nothing.

```bash
git add turbo.json apps/router ARCHITECTURE.md docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md
git commit -m "docs(router): runbook, smoke test, and spec corrections for the manifest and router

Assisted-by: AI"
```

---

## Self-review

**Spec coverage.**
Section 1: item schema (Task 1), `/versions.json` with derived fields, additive schema, headers, ETag, CORS, no deployment URLs (Tasks 2 and 6), Global Config storage and one-PATCH writes (Task 4), support matrix from the version config (Task 2), read model of one `getAll()` per isolate per 60 seconds with stale-on-error (Task 4).
Section 2: `@<id>` matching, mainline prefix stripping, root to mainline, unknown ids to 404, protection bypass on rewrites, no redeploy on publish (Tasks 3 and 6).
Not in S1 by design: the Blob mirror of `/versions.json` and `releasedAt`/`releaseUrl` collection (publisher, S2); the picker (S3); the publish workflow and triggers (S2).
The Blob mirror's shape is fixed by `assembleVersionsDocument`, so S2 only adds the upload.

**Placeholder scan.** Every code step carries its code; the only deliberate "adjust if" is the Next internal header name in `proxy.test.ts`, with the instruction to record what is observed.

**Type consistency.** `Manifest`, `ManifestSnapshot`, `ManifestReader`, `RouteTarget`, `RewritePlan`, `VersionsDocument`, `GlobalConfigTarget`, and `ManifestWrite` are defined once and used by the same names in every later task; `lineKey`/`tagKey` produce the keys `parseManifestItems` expects; `createVersionsHandler` takes a `() => ManifestReader`, which both the route file (`getManifestReader`) and the tests satisfy.
