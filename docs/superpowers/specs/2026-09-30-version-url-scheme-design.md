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

## Redirects

Every other form redirects with a 308 to its canonical form, keeping the rest of the path, the query, and the fragment.

| Request | Redirects to |
| --- | --- |
| `@2.38/<path>` (beta's old line form) | `v2.38/<path>` |
| `@2.38.1/<path>` (beta's old tag form) | `@v2.38.1/<path>` |
| `@v2.38/<path>` (classic's `@` line form) | `v2.38/<path>` |
| `@release%2F2.38/<path>` (classic's ref form) | `v2.38/<path>` |

A bare `v2.38` can never collide with a real page, because the sync's slugs never contain a dot.
An unknown version in any form returns the existing not-found page.

## Design

### One helper for the version segment

A single module, exported from `@coder/docs-manifest` and used everywhere, owns both directions:

- `versionSegment(version)` returns the canonical first segment: `v2.38` for a line, `@v2.38.1` for a tag, `@main` for main.
- `parseVersionSegment(segment, manifest)` returns the version a segment names and whether the segment is canonical, so the router can serve or redirect.

The private `VERSION_SIGIL` copies in `docs-next` (`version-routing.ts`, `llms-routes.ts`), `docs-ui` (`runtime-version-switcher.tsx`), and the build scripts (`archive-layout-helpers.mjs`, `build-versions.mjs`) move to it.

### Two pull requests

1. **Router first.**
   The router accepts the canonical forms and maps them onto the archives as they are stored today, still under `@2.38/`, so `v2.38`, `@v2.38.1`, and `@main` work before anything is republished.
   It redirects the classic-only forms (`@v2.38`, `@release%2F2.38`).
   The old beta forms (`@2.38`, `@2.38.1`) keep serving, because published pages still link to them.
2. **Engine and republish.**
   Builds emit the canonical prefix for asset paths, links, `llms.txt`, the sitemap, `versions.json`, and the version switcher, through `versionSegment`.
   The router then redirects the old beta forms.
   It must serve both storage layouts while archives are republished, choosing by the layout each manifest entry records.
   Nick then republishes every line and `main` with `republish-lines`, and the tags with its `tags` option.

## Testing

- Router tests for every row of both tables, including the mainline served at both URLs with no redirect, a redirect keeping the path, query, and fragment, and an unknown version in each form.
- A test that no module outside the shared helper builds a version segment by hand.
- The URL parity check's `version-url-form` category turns from a known gap into a pass.
- After the republish, a smoke run across one line, one tag, `main`, and the mainline at both URLs.

## Out of scope

- The mainline's canonical URL, which stays unprefixed.
- Patch tags on the classic site that were never published to the beta archive; they return the not-found page as any unknown version does.
