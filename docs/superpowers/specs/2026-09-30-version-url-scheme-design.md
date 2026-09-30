# Version URLs: `v` for release lines, `@v` for tags, `@main` for main

## Goal

Beta docs version URLs use the same forms as the classic site, so every existing link to a classic version keeps working after cutover.

| URL | Serves |
| --- | --- |
| `/beta-docs/<path>` | the mainline release line |
| `/beta-docs/v2.38/<path>` | the head of `release/2.38` |
| `/beta-docs/@v2.38.1/<path>` | the frozen archive of tag `v2.38.1` |
| `/beta-docs/@main/<path>` | `main` |

The mainline answers at both `/beta-docs/<path>` and `/beta-docs/v<mainline>/<path>`, with no redirect in either direction.
Its canonical link stays the unprefixed URL.

## Background

The per-version publishing design put every version under `@<id>`: `@2.38` for a line, `@2.38.1` for a tag, `@main` for main.
The router (`resolveRoute` in `packages/docs-manifest/src/route.ts`) only treats a first segment starting with `@` as a version, so `/beta-docs/v2.38/…` is looked up as a mainline page and returns 404.
The classic site accepts `v2.38`, `@v2.38`, `@v2.38.1`, and `@release%2F2.38`, and the URL parity check already lists the gap as `version-url-form`.

## Other forms

No beta-docs URL redirects to another beta-docs URL.
Redirects for the classic site's forms (`@v2.38`, `@release%2F2.38`) belong to the production cutover, when `/docs` moves to this engine, and are out of scope here.

- Beta's old forms, `@2.38/<path>` and `@2.38.1/<path>`, keep serving until the pages are rebuilt with the new prefixes, then stop.
- Every other form, including the classic-only ones, returns the existing not-found page.

A bare `v2.38` can never collide with a real page, because the sync's slugs never contain a dot.

## Design

### One helper for the version segment

A single module, exported from `@coder/docs-manifest` and used everywhere, owns both directions:

- `versionSegment(version)` returns the canonical first segment: `v2.38` for a line, `@v2.38.1` for a tag, `@main` for main.
- `parseVersionSegment(segment, manifest)` returns the version a segment names and whether the segment is canonical.

The private `VERSION_SIGIL` copies in `docs-next` (`version-routing.ts`, `llms-routes.ts`), `docs-ui` (`runtime-version-switcher.tsx`), and the build scripts (`archive-layout-helpers.mjs`, `build-versions.mjs`) move to it.

### Two pull requests

1. **Router first.**
   The router accepts the canonical forms and maps them onto the archives as they are stored today, still under `@2.38/`, so `v2.38`, `@v2.38.1`, and `@main` work before anything is republished.
   The old beta forms (`@2.38`, `@2.38.1`) keep serving, because published pages still link to them.
2. **Engine and republish.**
   Builds emit the canonical prefix for asset paths, links, `llms.txt`, the sitemap, `versions.json`, and the version switcher, through `versionSegment`.
   The router serves both storage layouts while archives are republished, choosing by the layout each manifest entry records, and stops serving the old beta forms once every entry uses the new layout.
   Nick then republishes every line and `main` with `republish-lines`, and the tags with its `tags` option.

## Testing

- Router tests for every row of the table, including the mainline served at both URLs with no redirect, the old beta forms, and an unknown or classic-only form returning not-found.
- A test that no module outside the shared helper builds a version segment by hand.
- The URL parity check's `version-url-form` category passes for `v2.38`; the classic-only forms stay a known gap until cutover.
- After the republish, a smoke run across one line, one tag, `main`, and the mainline at both URLs.

## Out of scope

- Redirects for the classic site's version forms, which belong to the production cutover.

- The mainline's canonical URL, which stays unprefixed.
- Patch tags on the classic site that were never published to the beta archive; they return the not-found page as any unknown version does.
