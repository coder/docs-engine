# Per-version compile passes: sub-project 1 (scoped compile + union stitch)

Design for the first sub-project of the per-version compile work, agreed with Nick on 2026-09-02 and updated the same day with the spike measurements recorded then.
Sub-projects 2–4 (content-addressed artifacts, invalidation policy, cross-pass search) are out of scope here and depend on this one.

## Problem

`apps/docs` (`@coder/docs-site`) compiles every version's MDX into one Next/Turbopack module graph (~2,620 pages for the six real versions).
Under a hard 8 GB memory limit (Linux container, no swap, 4 CPU) that build is OOM-killed 32 seconds into Turbopack compile, which is Vercel's exit 137 on standard and elastic machines.
The kill lands on the Turbopack parent process, so it is Rust-side compile memory: a V8 heap cap, fewer prerender workers, memory eviction, disabling the FS cache, and `--experimental-build-mode` phase splitting all fail to rescue it.
A build of a single version under the same limit succeeds, peaking at 5.79 GiB, and the largest version (v2.36, 457 pages) is the one measured.

## Goal

`pnpm build` in `apps/docs` produces the same static site as today's monolithic export while never compiling more than one version's content at a time, so a production deploy fits a standard 8 GB machine.

## Design

### One `next build` per version

A new orchestrator, `scripts/build-versions.mjs`, replaces `next build` as the app's `build` script.
It assumes a completed sync (`content/<id>` for every version, the shared `public/`, and the slug manifest below): under turbo the `sync` task runs first, and `pnpm build` runs it through `prebuild`.
For each version, in `latestLastSyncOrder(versions)`:

1. Move every other version's `content/<id>` and the shared `public/` into a holding directory (`.stage/.hold/`) with same-filesystem renames, so the pass sees only its own content.
   The collection slots in `source.config.ts` glob nonexistent directories and compile to empty collections; the full version list stays available to routing and the switcher.
   `public/` is held because `next build` copies it into `out/`, and nothing needs the image files at build time (`images.unoptimized`, links only), so each pass's output stays image-free.
2. Regenerate `.source/` with the `fumadocs-mdx` CLI, synchronously, before the build.
   The Next plugin also regenerates it during `next build` but does not await that work, so Turbopack can resolve against the previous pass's `.source/` whenever `content/` changed in between; this surfaced as intermittent pass-boundary failures during implementation and disappears once each pass starts from a `.source/` that matches its content.
   Then remove `.next/` and `out/`, run `next build` as a child process, and rename `out/` to `.stage/pass-<n>` (keyed by pass index, so no version id can collide with the hold directory `.stage/.hold` or nest inside another stage).
   A cold `.next` per pass is deliberate: a warm Turbopack cache from a different graph costs memory and time rather than saving them.
   After the build, assert the stage holds exactly as many pages under the version's URL prefix as the slug manifest lists for that version; this encodes "each pass emits exactly its own pages" as a build-time check, so an empty or wrong pass fails at pass 1 instead of after six.
3. Restore the held paths, in a `finally`, so a failed pass leaves `content/` and `public/` intact and the build exits non-zero without a partial `out/`; a restore failure is logged but never masks the build error that caused it.

Before the first pass the orchestrator fails fast unless the sync's outputs are present (`.generated/slug-manifest.json` and `content/<id>` for every version), and it refuses to start if `.stage/.hold` is non-empty from an interrupted run, telling the operator to run `pnpm sync` (which regenerates the held copies, which are derived data) and delete `.stage/`.
A missing binary surfaces as its own error rather than as an exit code of `null`.

Measured behavior this relies on: a pass for a non-latest version emits exactly its own `@<id>/…` pages (457/457 for v2.36, zero path differences against the monolith), the root emits only `404`/`_not-found`, and no other version's pages appear.

### Stitch = ordered directory union

After the passes, the first stage (`.stage/pass-<n>` for the first version in the same latest-last order) is renamed directly into `out/`, halving the peak disk footprint against copying every stage into a fresh directory, and the remaining stages are overlaid onto it in order, so the root files every pass emits (`404.html`, `_not-found/*`, `api/search`) resolve last-wins to the latest version, the same principle as the sync's existing `public/` ordering.
`public/` is then copied into `out/` exactly once, and `.stage/` is removed.
Chunk duplication is accepted: each pass carries ~1.9 MB of `_next/static` under its own hashes (only 3 of 25 chunk names coincide across builds), which is not worth deduplicating.

### Cross-version slug manifest

The version switcher resolves same-page targets on the server through `versionHasSlug(versionId, slug)` in `apps/docs/lib/sources.ts`, which today asks the target version's compiled collection.
In a pass every other collection is empty, so without a change every switch would land on the target's home page: a user-visible regression this sub-project must not ship.

The sync becomes the source of truth:

- `syncDocSource` (in `@coder/docs-build`) reports `pages: string[]`, the route of every page it wrote, relative to `baseUrl`: `""` for the root page, otherwise `admin/users`-style paths.
  These are the same routes it rewrites links to, so the manifest cannot disagree with the URLs.
- `scripts/sync-docs.mjs` collects them for every version into `.generated/slug-manifest.json` (`{ "<id>": ["", "admin", …] }`).
- `versionHasSlug` answers from that file, comparing `slug.join("/")` against the version's route set.

The monolithic dev build (`next dev`) and `typecheck` run the same sync first, so they read the same manifest; there is one code path.

## Testing

- Unit tests for the pure build helpers (hold/restore with nested ids and colliding basenames, ordered union with last-wins) and for the manifest helpers, in the app's existing `node:test` style.
- A unit test in `@coder/docs-build` pinning `result.pages` to the routes actually written.
- A parity e2e (`pnpm test:e2e`, not part of the default `test` glob) that builds the offline fixture both ways and asserts the stitched file set equals the monolithic one outside `_next/`, that root files are present once, that `public/` landed, and that v0.1's admin page links to `/admin` and `/@main/admin`: the same-page switcher targets that only the manifest can supply in a pass.

## Conditions carried by later sub-projects (not this one)

- Per-environment cache scopes before production reads compiled passes from a remote cache.
- Per-version sync scoping keyed on the resolved SHA.
- A runtime version-list manifest so stale historical pages list newly shipped versions.
- Cross-pass search assembly.

## Out of scope

`turbo.json` and `next.config.mjs` do not change.
The app's `vercel.json` sets `framework` to `null` and `outputDirectory` to `out`, so the stitched export is served as a plain static site: Vercel's Next.js preset derives a deployment's routes from the last `next build`'s manifests, not from `out/`, and served only the latest version once the passes were stitched.
The `offlinedocs` app is unaffected beyond the additive `pages` field on `SyncResult`.
