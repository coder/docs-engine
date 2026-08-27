# @coder/docs-sources

Versions/content providers for the Coder docs engine: the implementations of
`@coder/docs-config`'s `VersionsProvider` seam. Each provider acquires one docs
version's content and hands the engine a raw `DocSource` (files, `manifest.json`,
images). Acquisition lives here, alongside its write-side counterpart `syncDocSource`,
which materializes a `DocSource` onto disk for the `fumadocs-mdx` build; parsing
and rendering are the engine's job.

- `read-tree` (`readDocTree`) is the shared workhorse: it reads a docs root off
  disk into a `DocSource`, collecting every `.md`/`.mdx` file as raw Markdown,
  mapping every image to the root-absolute URL it is served at (a file at
  `images/icons/home.svg` is served at `/images/icons/home.svg`), and parsing
  the version's `manifest.json`. Dot-directories (for example coder/coder's
  `.style/`) are skipped unless `includeDotfiles` is set.
- `manifest` (`parseManifest`) validates a coder/coder `docs/manifest.json` into
  the `Manifest` contract, keeping only the declared fields and failing loudly
  on a malformed tree. It is dependency-free by design.
- `local-tree` (`createLocalTreeProvider`) serves a single docs tree already on
  disk: the bundled case (offline export and in-product docs), which never
  touches git or the network.
- `git-refs` (`createGitRefsProvider`) clones the content repo once into a cache
  directory and loads each version from a detached worktree checked out at its
  `ref`. A branch ref is a preview and a tag ref is a release; both are just git
  refs, so one provider covers branches and tags. A full clone keeps the history
  and every ref available.
- `sync` (`syncDocSource`) is the write-side counterpart to the loaders: it
  materializes one version's `DocSource` onto disk as a Fumadocs content tree -
  Markdown with injected frontmatter titles, the leading H1 stripped, and
  inter-doc links rewritten to their routes (prefixed per version) under a
  content root; images copied to their served paths under a public root; and a
  per-directory `meta.json` ordering derived from the manifest (via
  `@coder/docs-transforms`). One call materializes one version, so multi-version
  routing builds one Fumadocs source per synced directory. Strict by default: a
  dead link, a broken image, or a stale manifest entry fails the sync.

Both providers implement the same `VersionsProvider` interface, so a
static-export build (offline, in-product) and a server build (the public site)
consume them identically. Per-version redirect data rides along on the
`DocSource`; resolving it across versions is engine behavior handled separately.

## Develop

```sh
pnpm --filter @coder/docs-sources build      # tsc -> dist/
pnpm --filter @coder/docs-sources typecheck  # tsc --noEmit
pnpm --filter @coder/docs-sources test       # node --test via tsx
```
