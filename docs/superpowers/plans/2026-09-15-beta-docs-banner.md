# Beta Docs Banner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A manifest-controlled banner on every release-line and tag page of the beta docs that links to the same page on the current docs and can be switched on or off without a rebuild.

**Architecture:** One new Global Config item, `banner`, flows through the existing manifest parser into `/versions.json` as a `banner` field. A client hook in `@coder/docs-ui` fetches that document once per page load; a `BetaBanner` client component decides from the build's own version and slug whether to show, builds the legacy link, and remembers dismissal in `localStorage`. `DocsShell` gains a `topBanner` slot above the Fumadocs layout, and `apps/docs`'s versioned layout wires it up.

**Tech Stack:** Zod 4 (`z.looseObject`, `z.url`), React 19 client components, `node:test` with jsdom (docs-ui), Next 16 App Router (docs-next, apps/docs), Biome.

**Spec:** `docs/superpowers/specs/2026-09-15-beta-docs-banner-design.md`

## Global Constraints

- Markdown files: one sentence per line.
- No Linear or ticket IDs in any committed file; comments state invariants, never review rounds.
- Commit trailer exactly `Assisted-by: AI`; never name an AI model or vendor in committed text.
- `@coder/docs-ui` components never import `next/*`; plain anchors and buttons only.
- No inline `<script>` and no `style=` attributes in anything the banner renders (the CSP conformance check inspects built pages).
- `/versions.json` stays `schemaVersion` 1; new fields are additive.
- Hidden is the only failure mode of the banner: loading, fetch error, malformed document, disabled, development version, or dismissed all render nothing.
- Run docs-ui and docs-next tests through turbo or serially (`pnpm turbo run test --concurrency=1 --filter=...`); parallel runs starve and fail whole files in this environment.
- Format with `node_modules/.bin/biome format --write <files>` before committing (the `pnpm exec biome` wrapper crashes in this environment).

---

## File structure

| File | Responsibility |
| --- | --- |
| `packages/docs-manifest/src/items.ts` | `bannerItemSchema`, `BannerItem`, `BANNER_KEY`, `Manifest.banner`, parsing |
| `packages/docs-manifest/src/items.test.ts` | Schema and parser tests |
| `packages/docs-manifest/src/write.test.ts` | Write validation rejects a bad banner |
| `packages/docs-manifest/src/versions-document.ts` | `banner` field on `VersionsDocument` |
| `packages/docs-manifest/src/versions-document.test.ts` | Assembly emits the field |
| `apps/router/lib/versions-handler.test.ts` | Served document carries the field |
| `packages/docs-ui/src/versions-document-client.ts` | `useVersionsDocument` hook, `fetchVersionsDocument`, minimal document shape check |
| `packages/docs-ui/src/versions-document-client.test.tsx` | Hook states with a mocked fetch |
| `packages/docs-ui/src/beta-banner.tsx` | `BetaBanner`, `betaBannerHref`, `shouldShowBetaBanner`, dismissal helpers |
| `packages/docs-ui/src/beta-banner.test.tsx` | Pure helpers, rendering, dismissal, no inline script or style |
| `packages/docs-ui/src/index.ts` | Exports |
| `packages/docs-next/src/shell.tsx` | `topBanner` slot |
| `packages/docs-next/src/shell.test.tsx` | Slot renders above the layout |
| `apps/docs/app/[[...slug]]/layout.tsx` | Passes `BetaBanner` with version and slug |
| `apps/docs/scripts/stitch-parity.e2e.mjs` | Built HTML has the mount, no banner text |
| `apps/docs/README.md`, `apps/router/README.md` | Operator section and items example |

---

### Task 1: The `banner` manifest item

**Files:**
- Modify: `packages/docs-manifest/src/items.ts`
- Test: `packages/docs-manifest/src/items.test.ts`, `packages/docs-manifest/src/write.test.ts`

**Interfaces:**
- Produces: `export const BANNER_KEY = "banner"`; `export const bannerItemSchema` (Zod loose object); `export type BannerItem = { enabled: boolean; legacyBase: string; betaBase: string; message?: string }`; `Manifest.banner: BannerItem | undefined`; `parseManifestItems` fills it; `emptyManifest()` sets it `undefined`.

- [ ] **Step 1: Write the failing schema and parser tests**

Append to `packages/docs-manifest/src/items.test.ts` (add `BANNER_KEY` and `bannerItemSchema` to the import list from `./items.js`):

```ts
const banner = {
  enabled: true,
  legacyBase: "https://coder.com/docs",
  betaBase: "https://coder.com/beta-docs",
  message: "You are reading the beta documentation.",
};

test("bannerItemSchema accepts the documented item and additive fields", () => {
  assert.equal(bannerItemSchema.safeParse(banner).success, true);
  assert.equal(bannerItemSchema.safeParse({ ...banner, later: 1 }).success, true);
  assert.equal(bannerItemSchema.safeParse({ enabled: false, legacyBase: banner.legacyBase, betaBase: banner.betaBase }).success, true);
});

test("bannerItemSchema rejects unsafe or malformed bases and an oversized message", () => {
  for (const bad of [
    { ...banner, legacyBase: "http://coder.com/docs" },
    { ...banner, legacyBase: "https://coder.com/docs/" },
    { ...banner, betaBase: "https://coder.com/beta-docs?x=1" },
    { ...banner, betaBase: "https://coder.com/beta-docs#top" },
    { ...banner, message: "x".repeat(201) },
    { ...banner, message: "" },
    { legacyBase: banner.legacyBase, betaBase: banner.betaBase },
  ]) {
    assert.equal(bannerItemSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("parseManifestItems reads the banner item and leaves it undefined when absent", () => {
  assert.equal(parseManifestItems({}).banner, undefined);
  assert.equal(emptyManifest().banner, undefined);
  const manifest = parseManifestItems({ [BANNER_KEY]: banner, unrelated: { anything: true } });
  assert.deepEqual(manifest.banner, banner);
  assert.throws(() => parseManifestItems({ [BANNER_KEY]: { enabled: "yes" } }), ManifestParseError);
});
```

Append to `packages/docs-manifest/src/write.test.ts`, following the file's existing `fakeFetch` helper:

```ts
test("writeManifestItems rejects a malformed banner and never calls fetch", async () => {
  const { fetchImpl, calls } = fakeFetch({ status: 200, body: { status: "ok" } });
  await assert.rejects(
    writeManifestItems({ ...target, fetch: fetchImpl }, [
      { key: "banner", value: { enabled: true, legacyBase: "http://coder.com/docs", betaBase: "https://coder.com/beta-docs" } },
    ]),
  );
  assert.equal(calls.length, 0);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: FAIL with `bannerItemSchema` and `BANNER_KEY` not exported.

- [ ] **Step 3: Implement the item**

In `packages/docs-manifest/src/items.ts`, after `export const SUPPORT_KEY = "support";`:

```ts
export const BANNER_KEY = "banner";
```

After `export const mainlineSchema = z.string().regex(LINE_ID);`:

```ts
// A base is an https URL with a path and nothing after it, so a page path can
// be appended directly: `${legacyBase}/v2.36/install`.
const bannerBase = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return url.search === "" && url.hash === "" && !value.endsWith("/");
}, "base must be an https URL with no trailing slash, query, or fragment");

/**
 * The beta banner switch. Runtime-fed on purpose: frozen tag builds cannot be
 * rebuilt to remove a banner, so its existence, text, and targets live here
 * and reach every page through /versions.json.
 */
export const bannerItemSchema = z.looseObject({
  enabled: z.boolean(),
  legacyBase: bannerBase,
  betaBase: bannerBase,
  message: z.string().min(1).max(200).optional(),
});
export type BannerItem = z.infer<typeof bannerItemSchema>;
```

In the `Manifest` interface add, after `support`:

```ts
  /** The beta banner switch; undefined until written. */
  banner: BannerItem | undefined;
```

In `emptyManifest()` add `banner: undefined` to the returned object.

In `parseManifestItems`, add a branch before the closing of the `for` loop:

```ts
    } else if (key === BANNER_KEY) {
      manifest.banner = parseOrThrow(bannerItemSchema, value, key);
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test`
Expected: PASS, including the write test (`writeManifestItems` validates values by running `parseManifestItems`, so no change in `write.ts`).

- [ ] **Step 5: Format and commit**

```bash
node_modules/.bin/biome format --write packages/docs-manifest/src/items.ts packages/docs-manifest/src/items.test.ts packages/docs-manifest/src/write.test.ts
git add packages/docs-manifest/src/items.ts packages/docs-manifest/src/items.test.ts packages/docs-manifest/src/write.test.ts
git commit -m "feat(docs-manifest): the banner item

Assisted-by: AI"
```

---

### Task 2: The `banner` field in `/versions.json`

**Files:**
- Modify: `packages/docs-manifest/src/versions-document.ts`
- Test: `packages/docs-manifest/src/versions-document.test.ts`, `apps/router/lib/versions-handler.test.ts`

**Interfaces:**
- Consumes: `Manifest.banner`, `BannerItem` from Task 1.
- Produces: `VersionsDocument.banner: BannerEntry | null` where `export interface BannerEntry { enabled: boolean; legacyBase: string; betaBase: string; message: string | null }`.

- [ ] **Step 1: Write the failing assembly test**

Append to `packages/docs-manifest/src/versions-document.test.ts` (import `BANNER_KEY` and `parseManifestItems` from `./items.js` if not already imported, and `assembleVersionsDocument` from `./versions-document.js`):

```ts
test("assembleVersionsDocument carries the banner item, or null when absent", () => {
  const generatedAt = new Date("2026-09-15T12:00:00Z");
  assert.equal(assembleVersionsDocument(parseManifestItems({}), generatedAt).banner, null);
  const withBanner = parseManifestItems({
    [BANNER_KEY]: { enabled: true, legacyBase: "https://coder.com/docs", betaBase: "https://coder.com/beta-docs" },
  });
  assert.deepEqual(assembleVersionsDocument(withBanner, generatedAt).banner, {
    enabled: true,
    legacyBase: "https://coder.com/docs",
    betaBase: "https://coder.com/beta-docs",
    message: null,
  });
});
```

Append to `apps/router/lib/versions-handler.test.ts` (uses the file's existing `createVersionsHandler`, `parseManifestItems`, `lineKey`):

```ts
test("the served document carries the banner field", async () => {
  const withBanner = parseManifestItems({
    banner: { enabled: false, legacyBase: "https://coder.com/docs", betaBase: "https://coder.com/beta-docs" },
  });
  const bannerReader: ManifestReader = {
    read: async () => ({ manifest: withBanner, fetchedAt: Date.parse("2026-09-05T12:00:00Z") }),
  };
  const response = await createVersionsHandler(() => bannerReader)(new Request("https://docs.example/versions.json"));
  const body = await response.json();
  assert.deepEqual(body.banner, {
    enabled: false,
    legacyBase: "https://coder.com/docs",
    betaBase: "https://coder.com/beta-docs",
    message: null,
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-manifest test` then `pnpm turbo run test --concurrency=1 --filter=@coder/docs-router`
Expected: FAIL: `banner` is `undefined`, not `null`.

- [ ] **Step 3: Implement the field**

In `packages/docs-manifest/src/versions-document.ts`, after the `TagEntry` interface:

```ts
/** The beta banner switch as published; `message` is null when the item has none. */
export interface BannerEntry {
  enabled: boolean;
  legacyBase: string;
  betaBase: string;
  message: string | null;
}
```

Add to `VersionsDocument`, after `tags`:

```ts
  /** Present since the banner item was introduced; null when the item is unwritten. */
  banner: BannerEntry | null;
```

In `assembleVersionsDocument`'s returned object, after `tags,`:

```ts
    banner: manifest.banner
      ? {
          enabled: manifest.banner.enabled,
          legacyBase: manifest.banner.legacyBase,
          betaBase: manifest.banner.betaBase,
          message: manifest.banner.message ?? null,
        }
      : null,
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-manifest test` then `pnpm turbo run test typecheck --concurrency=1 --filter=@coder/docs-router --filter=@coder/docs-site`
Expected: PASS. If any existing test does a `deepEqual` on a whole document, add `banner: null` to its expected value.

- [ ] **Step 5: Format and commit**

```bash
node_modules/.bin/biome format --write packages/docs-manifest/src/versions-document.ts packages/docs-manifest/src/versions-document.test.ts apps/router/lib/versions-handler.test.ts
git add packages/docs-manifest/src/versions-document.ts packages/docs-manifest/src/versions-document.test.ts apps/router/lib/versions-handler.test.ts
git commit -m "feat(docs-manifest): expose the banner item in /versions.json

Assisted-by: AI"
```

---

### Task 3: The `useVersionsDocument` client hook

**Files:**
- Create: `packages/docs-ui/src/versions-document-client.ts`
- Test: `packages/docs-ui/src/versions-document-client.test.tsx`
- Modify: `packages/docs-ui/src/index.ts`

**Interfaces:**
- Produces:
  - `export interface VersionsDocumentBanner { enabled: boolean; legacyBase: string; betaBase: string; message: string | null }`
  - `export interface VersionsDocumentShape { schemaVersion: 1; banner: VersionsDocumentBanner | null; lines: unknown[] }` (only the fields this package reads; extra fields pass through untyped)
  - `export type VersionsDocumentState = { status: "loading"; document: null } | { status: "ready"; document: VersionsDocumentShape } | { status: "error"; document: null }`
  - `export function fetchVersionsDocument(url: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<VersionsDocumentShape | null>` (never throws; null on any failure)
  - `export function useVersionsDocument(url: string, options?: { fetchImpl?: typeof fetch }): VersionsDocumentState`
  - `export function resetVersionsDocumentCache(): void` (tests only)

`@coder/docs-ui` does not depend on `@coder/docs-manifest`, so the shape check is a small structural guard here, not the Zod schema.

- [ ] **Step 1: Write the failing tests**

Create `packages/docs-ui/src/versions-document-client.test.tsx`:

```tsx
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  fetchVersionsDocument,
  resetVersionsDocumentCache,
  useVersionsDocument,
  type VersionsDocumentState,
} from "./versions-document-client.js";

const good = {
  schemaVersion: 1,
  generatedAt: "2026-09-15T12:00:00.000Z",
  mainline: "2.37",
  lines: [],
  development: null,
  tags: [],
  banner: { enabled: true, legacyBase: "https://coder.com/docs", betaBase: "https://coder.com/beta-docs", message: null },
};

function fakeFetch(handler: () => Promise<Response> | Response): typeof fetch {
  return (async () => handler()) as unknown as typeof fetch;
}

test("fetchVersionsDocument returns the document for a well-formed 200", async () => {
  const doc = await fetchVersionsDocument("/beta-docs/versions.json", {
    fetchImpl: fakeFetch(() => new Response(JSON.stringify(good), { status: 200 })),
  });
  assert.deepEqual(doc?.banner, good.banner);
});

test("fetchVersionsDocument returns null on a non-200, a network error, a malformed body, or a timeout", async () => {
  assert.equal(
    await fetchVersionsDocument("/x", { fetchImpl: fakeFetch(() => new Response("nope", { status: 404 })) }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => {
        throw new TypeError("network");
      }),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", { fetchImpl: fakeFetch(() => new Response("{not json", { status: 200 })) }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => new Response(JSON.stringify({ schemaVersion: 2, lines: [] }), { status: 200 })),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => new Response(JSON.stringify({ ...good, banner: { enabled: "yes" } }), { status: 200 })),
    }),
    null,
  );
  const never: typeof fetch = ((_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
  assert.equal(await fetchVersionsDocument("/x", { fetchImpl: never, timeoutMs: 10 }), null);
});

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  resetVersionsDocumentCache();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

function Probe({ url, fetchImpl, onState }: { url: string; fetchImpl: typeof fetch; onState: (s: VersionsDocumentState) => void }) {
  const state = useVersionsDocument(url, { fetchImpl });
  onState(state);
  return <span data-status={state.status} />;
}

test("useVersionsDocument goes loading then ready, and shares one fetch per url", async () => {
  let calls = 0;
  const fetchImpl = fakeFetch(() => {
    calls += 1;
    return new Response(JSON.stringify(good), { status: 200 });
  });
  const states: string[] = [];
  await act(async () => {
    root.render(
      <>
        <Probe url="/beta-docs/versions.json" fetchImpl={fetchImpl} onState={(s) => states.push(s.status)} />
        <Probe url="/beta-docs/versions.json" fetchImpl={fetchImpl} onState={() => {}} />
      </>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(states[0], "loading");
  assert.equal(states.at(-1), "ready");
  assert.equal(calls, 1);
  assert.equal(container.querySelectorAll('[data-status="ready"]').length, 2);
});

test("useVersionsDocument reports error and stays hidden-safe on failure", async () => {
  const fetchImpl = fakeFetch(() => new Response("x", { status: 500 }));
  await act(async () => {
    root.render(<Probe url="/broken.json" fetchImpl={fetchImpl} onState={() => {}} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(container.querySelector("span")?.getAttribute("data-status"), "error");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm turbo run test --concurrency=1 --filter=@coder/docs-ui`
Expected: FAIL, module `./versions-document-client.js` not found.

- [ ] **Step 3: Implement the hook**

Create `packages/docs-ui/src/versions-document-client.ts`:

```ts
"use client";

import { useEffect, useState } from "react";

/**
 * The parts of the router's /versions.json this package reads. The document
 * is schemaVersion 1 and additive, so unknown fields are carried untyped; a
 * document that fails this structural check is treated as absent, never as
 * an error to surface, because every consumer here fails hidden.
 */
export interface VersionsDocumentBanner {
  enabled: boolean;
  legacyBase: string;
  betaBase: string;
  message: string | null;
}

export interface VersionsDocumentShape {
  schemaVersion: 1;
  banner: VersionsDocumentBanner | null;
  lines: unknown[];
}

export type VersionsDocumentState =
  | { status: "loading"; document: null }
  | { status: "ready"; document: VersionsDocumentShape }
  | { status: "error"; document: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBanner(value: unknown): value is VersionsDocumentBanner {
  if (!isRecord(value)) return false;
  return (
    typeof value.enabled === "boolean" &&
    typeof value.legacyBase === "string" &&
    typeof value.betaBase === "string" &&
    (value.message === null || typeof value.message === "string")
  );
}

function asDocument(value: unknown): VersionsDocumentShape | null {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.lines)) return null;
  const banner = value.banner === undefined || value.banner === null ? null : value.banner;
  if (banner !== null && !isBanner(banner)) return null;
  return { ...(value as Record<string, unknown>), schemaVersion: 1, lines: value.lines, banner } as VersionsDocumentShape;
}

/**
 * Fetch and validate the document. Never throws: a non-200, a network error,
 * a malformed body, or the timeout all resolve to null.
 */
export async function fetchVersionsDocument(
  url: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<VersionsDocumentShape | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!response.ok) return null;
    return asDocument(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// One in-flight or settled request per url for the life of the page, so the
// banner and the picker share a fetch instead of racing two.
const cache = new Map<string, Promise<VersionsDocumentShape | null>>();

/** Test seam: forget cached documents between cases. */
export function resetVersionsDocumentCache(): void {
  cache.clear();
}

function load(url: string, fetchImpl?: typeof fetch): Promise<VersionsDocumentShape | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = fetchVersionsDocument(url, { fetchImpl });
    cache.set(url, pending);
  }
  return pending;
}

/** Subscribe a component to the document at `url`; see `VersionsDocumentState`. */
export function useVersionsDocument(url: string, options: { fetchImpl?: typeof fetch } = {}): VersionsDocumentState {
  const [state, setState] = useState<VersionsDocumentState>({ status: "loading", document: null });
  const { fetchImpl } = options;
  useEffect(() => {
    let cancelled = false;
    load(url, fetchImpl).then((document) => {
      if (cancelled) return;
      setState(document ? { status: "ready", document } : { status: "error", document: null });
    });
    return () => {
      cancelled = true;
    };
  }, [url, fetchImpl]);
  return state;
}
```

Add to `packages/docs-ui/src/index.ts`:

```ts
export {
  fetchVersionsDocument,
  useVersionsDocument,
  type VersionsDocumentBanner,
  type VersionsDocumentShape,
  type VersionsDocumentState,
} from "./versions-document-client.js";
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm turbo run test typecheck lint --concurrency=1 --filter=@coder/docs-ui`
Expected: PASS.

- [ ] **Step 5: Format and commit**

```bash
node_modules/.bin/biome format --write packages/docs-ui/src/versions-document-client.ts packages/docs-ui/src/versions-document-client.test.tsx packages/docs-ui/src/index.ts
git add packages/docs-ui/src/versions-document-client.ts packages/docs-ui/src/versions-document-client.test.tsx packages/docs-ui/src/index.ts
git commit -m "feat(docs-ui): a shared client hook for /versions.json

Assisted-by: AI"
```

---

### Task 4: The `BetaBanner` component

**Files:**
- Create: `packages/docs-ui/src/beta-banner.tsx`
- Test: `packages/docs-ui/src/beta-banner.test.tsx`
- Modify: `packages/docs-ui/src/index.ts`

**Interfaces:**
- Consumes: `useVersionsDocument`, `VersionsDocumentBanner` from Task 3.
- Produces:
  - `export interface BetaBannerVersion { id: string; channel?: string; root: boolean }`
  - `export function betaBannerHref(legacyBase: string, version: BetaBannerVersion, slug: string[]): string`
  - `export function shouldShowBetaBanner(banner: VersionsDocumentBanner | null | undefined, version: BetaBannerVersion | null): boolean`
  - `export function betaBannerStorageKey(message: string | null): string`
  - `export function BetaBanner(props: { versionsUrl: string; version: BetaBannerVersion | null; slug: string[]; fetchImpl?: typeof fetch; storage?: Pick<Storage, "getItem" | "setItem"> | null }): JSX.Element | null`

- [ ] **Step 1: Write the failing tests**

Create `packages/docs-ui/src/beta-banner.test.tsx`:

```tsx
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { BetaBanner, betaBannerHref, betaBannerStorageKey, shouldShowBetaBanner } from "./beta-banner.js";
import { resetVersionsDocumentCache } from "./versions-document-client.js";

const legacy = "https://coder.com/docs";
const enabled = { enabled: true, legacyBase: legacy, betaBase: "https://coder.com/beta-docs", message: null };

test("betaBannerHref maps mainline, line, tag, and empty slug onto the legacy site", () => {
  assert.equal(betaBannerHref(legacy, { id: "2.37", root: true }, ["admin", "users"]), `${legacy}/admin/users`);
  assert.equal(betaBannerHref(legacy, { id: "2.36", root: false }, ["admin", "users"]), `${legacy}/v2.36/admin/users`);
  assert.equal(betaBannerHref(legacy, { id: "2.36.4", root: false }, ["install"]), `${legacy}/v2.36/install`);
  assert.equal(betaBannerHref(legacy, { id: "2.37", root: true }, []), legacy);
  assert.equal(betaBannerHref(legacy, { id: "2.36", root: false }, []), `${legacy}/v2.36`);
  assert.equal(betaBannerHref(legacy, { id: "2.36", root: false }, ["a b", "c/d"]), `${legacy}/v2.36/a%20b/c%2Fd`);
});

test("shouldShowBetaBanner is true only for an enabled banner on a non-development version", () => {
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36", channel: "stable", root: false }), true);
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36.4", root: false }), true);
  assert.equal(shouldShowBetaBanner({ ...enabled, enabled: false }, { id: "2.36", root: false }), false);
  assert.equal(shouldShowBetaBanner(null, { id: "2.36", root: false }), false);
  assert.equal(shouldShowBetaBanner(undefined, { id: "2.36", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, { id: "main", channel: "development", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, { id: "main", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.38", channel: "development", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, null), false);
});

test("betaBannerStorageKey changes with the message so a new message reappears once", () => {
  assert.notEqual(betaBannerStorageKey("a"), betaBannerStorageKey("b"));
  assert.equal(betaBannerStorageKey(null), betaBannerStorageKey(null));
  assert.match(betaBannerStorageKey("x"), /^coder-docs-beta-banner:/);
});

test("BetaBanner renders nothing before data and ships no inline script or style", () => {
  const html = renderToStaticMarkup(
    <BetaBanner versionsUrl="/beta-docs/versions.json" version={{ id: "2.36", root: false }} slug={["install"]} />,
  );
  assert.equal(html, "");
});

const doc = { schemaVersion: 1, lines: [], development: null, tags: [], mainline: "2.37", generatedAt: "", banner: enabled };
function fakeFetch(body: unknown, status = 200): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}
function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    map,
  };
}

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  resetVersionsDocumentCache();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test("BetaBanner shows on a line page with the legacy link, and hides on main", async () => {
  const storage = memoryStorage();
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/beta-docs/versions.json"
        version={{ id: "2.36", channel: "stable", root: false }}
        slug={["admin", "users"]}
        fetchImpl={fakeFetch(doc)}
        storage={storage}
      />,
    );
  });
  await settle();
  const region = container.querySelector('[role="region"]');
  assert.ok(region, "banner region rendered");
  assert.equal(region?.getAttribute("aria-label"), "Beta documentation notice");
  assert.equal(container.querySelector("a")?.getAttribute("href"), `${legacy}/v2.36/admin/users`);
  assert.equal(container.innerHTML.includes("<script"), false);
  assert.equal(container.innerHTML.includes("style="), false);

  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/beta-docs/versions.json"
        version={{ id: "main", channel: "development", root: false }}
        slug={[]}
        fetchImpl={fakeFetch(doc)}
        storage={storage}
      />,
    );
  });
  await settle();
  assert.equal(container.querySelector('[role="region"]'), null);
});

test("BetaBanner hides when disabled, on fetch failure, and after dismissal, tolerating a throwing storage", async () => {
  await act(async () => {
    root.render(
      <BetaBanner versionsUrl="/a.json" version={{ id: "2.36", root: false }} slug={[]} fetchImpl={fakeFetch({ ...doc, banner: { ...enabled, enabled: false } })} storage={memoryStorage()} />,
    );
  });
  await settle();
  assert.equal(container.querySelector('[role="region"]'), null);

  resetVersionsDocumentCache();
  await act(async () => {
    root.render(<BetaBanner versionsUrl="/b.json" version={{ id: "2.36", root: false }} slug={[]} fetchImpl={fakeFetch("x", 500)} storage={memoryStorage()} />);
  });
  await settle();
  assert.equal(container.querySelector('[role="region"]'), null);

  resetVersionsDocumentCache();
  const storage = memoryStorage();
  await act(async () => {
    root.render(<BetaBanner versionsUrl="/c.json" version={{ id: "2.36", root: false }} slug={[]} fetchImpl={fakeFetch(doc)} storage={storage} />);
  });
  await settle();
  const button = container.querySelector("button");
  assert.ok(button, "dismiss button rendered");
  await act(async () => {
    button?.click();
  });
  assert.equal(container.querySelector('[role="region"]'), null);
  assert.equal(storage.map.get(betaBannerStorageKey(null)), "1");

  resetVersionsDocumentCache();
  const throwing = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  await act(async () => {
    root.render(<BetaBanner versionsUrl="/d.json" version={{ id: "2.36", root: false }} slug={[]} fetchImpl={fakeFetch(doc)} storage={throwing} />);
  });
  await settle();
  assert.ok(container.querySelector('[role="region"]'), "a throwing storage still shows the banner");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm turbo run test --concurrency=1 --filter=@coder/docs-ui`
Expected: FAIL, module `./beta-banner.js` not found.

- [ ] **Step 3: Implement the component**

Create `packages/docs-ui/src/beta-banner.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { useVersionsDocument, type VersionsDocumentBanner } from "./versions-document-client.js";

/** What a build knows about the version it is rendering. */
export interface BetaBannerVersion {
  id: string;
  channel?: string;
  root: boolean;
}

const STORAGE_PREFIX = "coder-docs-beta-banner:";
const DEFAULT_MESSAGE = "You are reading the beta documentation.";

/** The legacy line for a version id: a tag's `X.Y.Z` collapses to its line `X.Y`. */
function legacyLine(id: string): string {
  const parts = id.split(".");
  return parts.length > 2 ? parts.slice(0, 2).join(".") : id;
}

/**
 * The same page on the legacy site: `${legacyBase}/<slug>` for the mainline,
 * `${legacyBase}/vX.Y/<slug>` otherwise, with no trailing slash (the legacy
 * site's form) and each segment URL-encoded.
 */
export function betaBannerHref(legacyBase: string, version: BetaBannerVersion, slug: string[]): string {
  const segments = slug.map((segment) => encodeURIComponent(segment));
  if (!version.root) segments.unshift(`v${legacyLine(version.id)}`);
  return segments.length === 0 ? legacyBase : `${legacyBase}/${segments.join("/")}`;
}

/** Enabled banner, and a release line or tag: never `main`, never a development line. */
export function shouldShowBetaBanner(
  banner: VersionsDocumentBanner | null | undefined,
  version: BetaBannerVersion | null,
): boolean {
  if (!banner?.enabled || version === null) return false;
  return version.id !== "main" && version.channel !== "development";
}

/** The dismissal key includes the message so a changed message reappears once. */
export function betaBannerStorageKey(message: string | null): string {
  return `${STORAGE_PREFIX}${message ?? ""}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readDismissed(storage: StorageLike | null, key: string): boolean {
  try {
    return storage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(storage: StorageLike | null, key: string): void {
  try {
    storage?.setItem(key, "1");
  } catch {
    // Storage blocked or full: the banner simply shows again next load.
  }
}

/**
 * The beta banner. Fed at runtime from /versions.json so frozen tag builds
 * never need a rebuild to gain or lose it; the build supplies only its own
 * version and page. Renders nothing while loading, on any failure, when the
 * manifest disables it, on development versions, or after dismissal.
 */
export function BetaBanner({
  versionsUrl,
  version,
  slug,
  fetchImpl,
  storage,
}: {
  versionsUrl: string;
  version: BetaBannerVersion | null;
  slug: string[];
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  /** Test seam; production uses window.localStorage, tolerating its absence. */
  storage?: StorageLike | null;
}) {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  const banner = state.status === "ready" ? state.document.banner : null;
  const key = betaBannerStorageKey(banner?.message ?? null);
  const [dismissed, setDismissed] = useState(false);
  const store = storage === undefined ? defaultStorage() : storage;

  useEffect(() => {
    if (banner) setDismissed(readDismissed(store, key));
  }, [banner, key, store]);

  if (!shouldShowBetaBanner(banner, version) || dismissed || banner === null || version === null) return null;

  const href = betaBannerHref(banner.legacyBase, version, slug);
  return (
    <div
      role="region"
      aria-label="Beta documentation notice"
      className="flex items-center justify-center gap-3 border-b border-fd-border bg-fd-accent px-4 py-2 text-sm text-fd-accent-foreground"
    >
      <span>{banner.message ?? DEFAULT_MESSAGE}</span>
      <a href={href} rel="noopener" className="font-medium underline underline-offset-4">
        Switch to the current documentation
      </a>
      <button
        type="button"
        aria-label="Dismiss the beta documentation notice"
        className="ml-2 rounded px-2 py-1 hover:bg-fd-accent-foreground/10 focus-visible:outline focus-visible:outline-2"
        onClick={() => {
          writeDismissed(store, key);
          setDismissed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
```

Add to `packages/docs-ui/src/index.ts`:

```ts
export {
  BetaBanner,
  betaBannerHref,
  betaBannerStorageKey,
  shouldShowBetaBanner,
  type BetaBannerVersion,
} from "./beta-banner.js";
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm turbo run test typecheck lint --concurrency=1 --filter=@coder/docs-ui`
Expected: PASS. If the `useEffect` dependency on `store` re-runs each render because `defaultStorage()` returns a new reference, hoist `const store = useMemo(...)` or compute it once with `useState(() => ...)`; the tests pin the behavior, not the mechanism.

- [ ] **Step 5: Format and commit**

```bash
node_modules/.bin/biome format --write packages/docs-ui/src/beta-banner.tsx packages/docs-ui/src/beta-banner.test.tsx packages/docs-ui/src/index.ts
git add packages/docs-ui/src/beta-banner.tsx packages/docs-ui/src/beta-banner.test.tsx packages/docs-ui/src/index.ts
git commit -m "feat(docs-ui): the beta banner, fed by /versions.json

Assisted-by: AI"
```

---

### Task 5: The `topBanner` slot and the `apps/docs` wiring

**Files:**
- Modify: `packages/docs-next/src/shell.tsx`, `apps/docs/app/[[...slug]]/layout.tsx`, `apps/docs/scripts/stitch-parity.e2e.mjs`
- Test: `packages/docs-next/src/shell.test.tsx`

**Interfaces:**
- Consumes: `BetaBanner`, `BetaBannerVersion` from Task 4; `resolveSlug`, `normalizeBasePath` already used by the layout.
- Produces: `DocsShell` prop `topBanner?: ReactNode`, rendered inside `DocsProvider` and before `DocsLayout`, wrapped in `<div data-top-banner>`.

- [ ] **Step 1: Write the failing shell test**

Read `packages/docs-next/src/shell.test.tsx` first: it documents why `DocsLayout` cannot render under `renderToStaticMarkup` in this environment, so the test asserts on the prop's plumbing, not a full render. Append:

```tsx
test("DocsShell accepts a topBanner and places it before the layout", () => {
  // The shell's element tree is inspected without rendering DocsLayout (see the
  // file header): the provider's first child must be the top-banner wrapper.
  const element = DocsShell({
    source: { pageTree: { name: "root", children: [] } } as never,
    children: null,
    topBanner: <span data-testid="banner">beta</span>,
  }) as unknown as { props: { children: unknown } };
  const children = element.props.children as { props?: { "data-top-banner"?: string; children?: unknown } }[];
  const first = Array.isArray(children) ? children[0] : children;
  assert.equal(first?.props?.["data-top-banner"], "");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm turbo run test --concurrency=1 --filter=@coder/docs-next`
Expected: FAIL: the provider's children is the `DocsLayout` element, not a wrapper.

- [ ] **Step 3: Add the slot**

In `packages/docs-next/src/shell.tsx`, add to the destructured props and their type:

```tsx
  topBanner,
```

```tsx
  /**
   * Content rendered full-width above the docs layout (the beta banner slot).
   * Distinct from `sidebarBanner`, which the version switcher occupies.
   */
  topBanner?: ReactNode;
```

Replace the returned tree so the wrapper always precedes the layout (an empty wrapper is harmless and keeps the structure stable for tests and the e2e):

```tsx
  return (
    <DocsProvider context={context} options={providerOptions}>
      <div data-top-banner="">{topBanner}</div>
      <DocsLayout
        tree={source.pageTree}
        sidebar={{
          banner: sidebarBanner,
          footer: <Copyright year={year} className="text-xs text-fd-muted-foreground" />,
        }}
        {...createBaseOptions(options)}
      >
        {children}
      </DocsLayout>
    </DocsProvider>
  );
```

- [ ] **Step 4: Wire the layout**

In `apps/docs/app/[[...slug]]/layout.tsx`, add `BetaBanner` to the `@coder/docs-ui` import and compute the banner's inputs next to `options`:

```tsx
import { BetaBanner, VersionSwitcher } from "@coder/docs-ui";
```

```tsx
  // The banner is fed by the router's /versions.json at runtime; the build
  // contributes only the version and page it is rendering. `root` is the
  // version marked latest, which in a single-version build is DOCS_VERSION_ROOT.
  const bannerVersion = resolved
    ? { id: resolved.version.id, channel: resolved.version.channel, root: resolved.version.latest === true }
    : null;
```

And pass the slot:

```tsx
    <DocsShell
      source={source}
      sidebarBanner={<VersionSwitcher options={options} />}
      topBanner={<BetaBanner versionsUrl={`${basePath}/versions.json`} version={bannerVersion} slug={resolved?.slug ?? []} />}
      providerOptions={{ search: { from: searchFrom } }}
    >
```

- [ ] **Step 5: Extend the stitch e2e**

In `apps/docs/scripts/stitch-parity.e2e.mjs`, inside the test callback after the existing HTML assertions (the file already holds `captured` HTML for `admin/index.html` as `adminHtml`), add:

```js
    // The banner is runtime-fed: the built page carries its mount and none of
    // its text, so a page opened without /versions.json shows nothing.
    assert.match(adminHtml, /data-top-banner=""/);
    assert.doesNotMatch(adminHtml, /Switch to the current documentation/);
```

- [ ] **Step 6: Run everything**

Run: `pnpm turbo run typecheck lint test --concurrency=1 --filter=@coder/docs-next --filter=@coder/docs-site --filter=@coder/offlinedocs` then `pnpm --filter @coder/docs-site test:e2e:stitch` and `pnpm --filter @coder/docs-site test:e2e:single` and `pnpm --filter @coder/docs-site csp:check` (check the exact script name in `apps/docs/package.json`).
Expected: all PASS; the CSP check is unchanged because the banner ships no inline script.

- [ ] **Step 7: Format and commit**

```bash
node_modules/.bin/biome format --write packages/docs-next/src/shell.tsx packages/docs-next/src/shell.test.tsx 'apps/docs/app/[[...slug]]/layout.tsx' apps/docs/scripts/stitch-parity.e2e.mjs
git add packages/docs-next/src/shell.tsx packages/docs-next/src/shell.test.tsx 'apps/docs/app/[[...slug]]/layout.tsx' apps/docs/scripts/stitch-parity.e2e.mjs
git commit -m "feat(docs-site): render the beta banner above the docs layout

Assisted-by: AI"
```

---

### Task 6: Operator documentation

**Files:**
- Modify: `apps/docs/README.md`, `apps/router/README.md`

- [ ] **Step 1: Add the runbook section**

In `apps/docs/README.md`, inside "Single-version builds and the publisher", before "### Cutover checklist", add:

```markdown
### The beta banner

Every release-line and tag page can show a banner linking to the same page on the current documentation, and the current documentation can show one linking back.
Both are switched by one manifest item, `banner`, read at runtime from `/versions.json`, so frozen tags never need a rebuild to gain or lose it.
`main` and development lines never show it, because the current site has no counterpart for them.

Turn it on:

```sh
cat > banner.json <<'EOF'
{ "banner": { "enabled": true, "legacyBase": "https://coder.com/docs", "betaBase": "https://coder.com/beta-docs", "message": "You are reading the beta documentation." } }
EOF
pnpm --filter @coder/docs-manifest manifest write --file banner.json
```

Turn it off with the same file and `"enabled": false`.
Readers see the change within the router's 60 second cache window; nothing redeploys.
The banner links to `<legacyBase>/<slug>` for the mainline and `<legacyBase>/vX.Y/<slug>` for any other line; a tag links to its line, since the current site has no tag pages.
Dismissal is remembered per browser and keyed on the message text, so a changed message shows once more.
A page opened by its raw deployment URL has no `/versions.json` and shows no banner.
```

- [ ] **Step 2: Add the item to the router README**

In `apps/router/README.md`, where the manifest items are listed, add a row or bullet:

```markdown
- `banner`: `{ enabled, legacyBase, betaBase, message? }`, the beta banner switch; exposed in `/versions.json` as `banner` and read by the docs builds at runtime.
```

- [ ] **Step 3: Commit**

```bash
git add apps/docs/README.md apps/router/README.md
git commit -m "docs: operating the beta banner

Assisted-by: AI"
```

---

## Self-review

- Spec coverage: manifest item and write validation (Task 1); `/versions.json` field and router test (Task 2); hook with timeout, never-throw, shared fetch (Task 3); show rule, link builder, dismissal, accessibility, no inline script (Task 4); `topBanner` slot, layout wiring including `root` from `latest`, offline export untouched, e2e resting-state assertion, CSP check (Task 5); runbook and items example (Task 6). The coder.com half is out of scope by the spec.
- Placeholders: none; every step carries its code.
- Type consistency: `BetaBannerVersion { id, channel?, root }` is used identically in Tasks 4 and 5; `VersionsDocumentBanner.message` is `string | null` in Tasks 2, 3, and 4; `BANNER_KEY` is `"banner"` everywhere.
