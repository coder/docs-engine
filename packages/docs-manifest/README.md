# @coder/docs-manifest

The version manifest for the per-version docs platform.
It owns the Global Config item schemas, the `/versions.json` document with its derived fields, request routing from a path to a version deployment, a cached reader, and the write client the publisher uses.

## Store layout

One Global Config item per version, keyed with hyphens because store keys allow only letters, digits, `_`, and `-`.

| Key           | Value                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------- |
| `line_<X-Y>`  | `{ id, label, ref, sha, deployment, publishedAt, engine?, layout? }`                          |
| `tag_<X-Y-Z>` | `{ id, line, ref, sha, deployment, publishedAt, releasedAt?, releaseUrl?, engine?, layout? }` |
| `dev_main`    | `{ id: "main", ref: "main", sha, deployment, publishedAt, engine?, layout? }`                 |
| `mainline`    | `"<X.Y>"`, the line served at the root                                                        |
| `support`     | `{ "<X.Y>": "mainline" \| "stable" \| "security" \| "esr" }`                                  |
| `banner`      | `{ enabled, legacyBase, betaBase, message? }`, the beta banner switch                         |

The item's `id` is authoritative; `lineKey()` and `tagKey()` derive the key from it.
Items are parsed as loose objects so a reader built this year keeps reading items that gain fields later.
`deployment` is an https origin, optionally with a path prefix such as the Blob archive's `versions/<id>/<sha>`, and never a trailing slash.
`engine` records the 40-hex commit of the docs engine (this repository) that built the item, when known.
`layout` records how the build's objects are stored: `"canonical"` under `versionSegment(id)`, and a missing `layout` under `@<id>`, the layout every entry had before the field existed.

## `/versions.json`

`assembleVersionsDocument(manifest, generatedAt)` derives `support` (`supported` when the line is in the matrix, `development` when it has no tags, otherwise `unsupported`), `hotfixes` (highest patch, or `null`), newest-first `tags`, and `root`.
Deployment URLs never appear in the document.

## Routing

`resolveRoute(pathname, manifest, { basePath })` maps a request to `{ deployment, path, versionId }`.
The first segment names a version in the classic site's forms: `v2.38` for a line, `@v2.38.1` for a tag, and `@main` for main.
A version path is forwarded under the segment the entry's `layout` names (`storedVersionSegment`): `versionSegment(id)` for `layout: "canonical"`, which every publish now records, and `@<id>` for an entry published before it.
Beta's old `@2.38` and `@2.38.1` forms still resolve while any entry has no `layout` (`oldFormsServed`), because pages not yet rebuilt link to them, and resolve to `null` once every entry has one; the classic-only `@v2.38`, `@release%2F2.38` and `@release/2.38` never do.
`classicVersionRedirect(pathname, manifest, { basePath })` names the canonical path for those classic-only forms of a line the manifest carries (`/v2.38/<path>`), after the same fail-closed checks, and `null` for anything else; the router answers it with a 301.
The mainline's prefix (`v2.37`) is stripped because that deployment is built at the root, so `/v2.37/<path>` and `/<path>` serve the same object with no redirect.
Any other path, including `/_next/*`, goes to the mainline deployment; an unknown version in any form, a version segment with an encoded dot, slash, or backslash, and a `v<major>.<minor>` segment the manifest lacks, resolves to `null`.
`versionSegment(id)` builds the canonical segment and `parseVersionSegment(segment, manifest)` reads one, from `@coder/docs-manifest` or its dependency-free `@coder/docs-manifest/version-segment` subpath.
Every build, script, and client component takes its version segments from that module; `src/version-segment-scan.test.ts` fails on a segment built by hand anywhere else.
A configured base path is stripped for matching and kept in the forwarded path.

## CLI

```
pnpm --filter @coder/docs-manifest build
pnpm --filter @coder/docs-manifest manifest create --slug docs-versions
pnpm --filter @coder/docs-manifest manifest validate --file items.json
pnpm --filter @coder/docs-manifest manifest write --file items.json
pnpm --filter @coder/docs-manifest manifest show
```

`create`, `write`, and `show` read `VERCEL_TOKEN` and `VERCEL_TEAM_ID`; `write` and `show` also read `DOCS_VERSIONS_GLOBAL_CONFIG_ID`.
`write` validates the whole file first and sends every key in one PATCH, so a partial write is impossible.
A key whose value is `null` is deleted; the publisher's rollback uses this to remove an item a failed publish created.
`writeManifestItems` itself validates every value against the item schemas before sending, so a malformed value can never reach the store, regardless of which caller invokes it.
