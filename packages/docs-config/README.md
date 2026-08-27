# @coder/docs-config

Typed configuration schema and shared contract types for the Coder docs engine.
This is the low-level contract the rest of the engine builds on; it has no
dependency on the other `@coder/*` packages.

## Versions and content-provider contract

Multi-version docs are assembled at build time: a *versions provider* enumerates
the versions that exist and loads each version's content, and the engine turns
that into versioned routes, a version switcher, and (later) cross-version
redirects. This package defines the data contract for that seam.

- `DocVersion` describes one version: a stable `id`, a display `label`, the
  source `ref`, an optional `channel` badge (mainline/stable/security/esr/main),
  and optional `latest`/`hidden` flags. Exactly one version is `latest` (served
  at the site root, unprefixed); a `hidden` version builds but stays out of the
  switcher.
- `VersionsProvider` is the injected object the engine calls at build time:
  `listVersions()` enumerates versions and `loadVersion(version)` returns that
  version's `DocSource`.
- `DocSource` is one loaded version: its `files` (raw Markdown), the coder/coder
  `manifest` (sidebar/nav), its resolved `images`, and an optional `redirects`
  map.
- `Manifest`/`ManifestNode` mirror coder/coder's `manifest.json`.
- `parseVersions` validates a content-side version list (a `versions.json`) with
  zod: it checks required fields, unique ids, and exactly one `latest`.

Provider implementations live in `@coder/docs-sources`; this package only owns
the types and the `versions.json` validation.

## Develop

```sh
pnpm --filter @coder/docs-config build      # tsc -> dist/
pnpm --filter @coder/docs-config typecheck  # tsc --noEmit
pnpm --filter @coder/docs-config test       # node --test via tsx
```
