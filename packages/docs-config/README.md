# @coder/docs-config

Typed configuration schema and shared contract types for the Coder docs engine.
This is the low-level contract the rest of the engine builds on; it has no dependency on the other `@coder/*` packages.

## Versions and content-provider contract

Multi-version docs are assembled at build time: a *versions provider* enumerates the versions that exist and loads each version's content, and the engine turns that into versioned routes, a version switcher, and (later) cross-version redirects.
This package defines the data contract for that seam.

- `DocVersion` describes one version: a stable `id`, a display `label`, the source `ref`, an optional `channel` badge (mainline/stable/security/esr/main), and optional `latest`/`hidden` flags.
  Exactly one version is `latest` (served at the site root, unprefixed); a `hidden` version builds but stays out of the switcher.
- `DocVersion.pipeline` is an optional per-version options bag: `strict` (content defects fail the sync) and `manifest` (`strict` or `lenient` manifest parsing).
  `resolveVersionPipeline(version)` fills in the defaults: living refs (`latest` or the `development` channel) are strict, historical releases are lenient, and the manifest mode follows `strict` unless set.
- `VersionsProvider` is the injected object the engine calls at build time: `listVersions()` enumerates versions and `loadVersion(version)` returns that version's `DocSource`.
- `DocSource` is one loaded version: its `files` (raw Markdown), the coder/coder `manifest` (sidebar/nav), its resolved `images`, and an optional `redirects` map.
- `Manifest`/`ManifestNode` mirror coder/coder's `manifest.json`.
- `parseManifest(input, { mode, onIssue })` validates a manifest.
  Strict mode (the default) throws on the first defect; lenient mode reports every defective route node to `onIssue` and drops it with its subtree.
- `parseVersions` validates a content-side version list (a `versions.json`) with zod: it checks required fields, unique ids, and exactly one `latest`.

Provider implementations live in `@coder/docs-sources`; this package only owns the types and the `versions.json` validation.

## GitHub credentials

`createGitHubTokenResolver()` returns the token the release-schedule fetch sends, for the router and the build scripts alike: an installation token of the GitHub App in `DOCS_GITHUB_APP_ID` and `DOCS_GITHUB_APP_PRIVATE_KEY`, then `DOCS_GITHUB_TOKEN`, then none.
With `DOCS_GITHUB_APP_INSTALLATION_ID` unset, it looks up the app's installation on the `coder` organization (`GET /orgs/coder/installation`) once.
It signs the app's JWT with WebCrypto, so it runs on Node and edge runtimes, and accepts the PKCS#1 key GitHub issues as well as PKCS#8.
It keeps the installation token until five minutes before it expires, and never throws: any failure to mint is logged without the key and falls back.
`resolveGitHubToken()` is the one-shot form the scripts use.

## Client entry

The package root re-exports the zod schemas, so importing it from a client component bundles zod into every page.
Browser code imports `@coder/docs-config/client` instead: the render-context types and defaults, the release schedule's types and display helpers, the doc states, the code-title helpers, and `USER_CONTENT_PREFIX`.
`readReleaseSchedule` there validates a schedule without zod; its tests check that it accepts and returns exactly what `releaseScheduleSchema` does.
`client-entry.test.ts` fails if the client entry reaches any package, and the docs site's `first-load:check` fails if zod reaches a page's first-load JavaScript.

## Develop

```sh
pnpm --filter @coder/docs-config build      # tsc -> dist/
pnpm --filter @coder/docs-config typecheck  # tsc --noEmit
pnpm --filter @coder/docs-config test       # node --test via tsx
```
