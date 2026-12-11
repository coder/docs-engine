# @coder/docs-sources

Versions/content providers for the Coder docs engine: the implementations of `@coder/docs-config`'s `VersionsProvider` seam.
Each provider acquires one docs version's content and hands the engine a raw `DocSource` (files, `manifest.json`, images).
Acquisition lives here; parsing and rendering are the engine's job.
The write-side counterpart is `@coder/docs-build`'s `syncDocSource`, which materializes a `DocSource` onto disk for the `fumadocs-mdx` build.

- `read-tree` (`readDocTree`) is the shared workhorse: it reads a docs root off disk into a `DocSource`, collecting every `.md`/`.mdx` file as raw Markdown, mapping every image to the root-absolute URL it is served at (a file at `images/icons/home.svg` is served at `/images/icons/home.svg`), and parsing the version's `manifest.json`.
  Dot-directories (for example coder/coder's `.style/`) are skipped unless `includeDotfiles` is set.
  If the docs root holds an `experiments.json` (generated in coder/coder from `codersdk.ExperimentsKnown`), it is parsed into `DocSource.experiments`; a malformed file fails the load, a missing one leaves the field undefined.
  With `lastModified: true` it also fills `DocSource.lastModified`, each doc file's last commit date, from `readGitLastModified`; both providers pass the option through.
- `last-modified` (`readGitLastModified`) runs one `git log --first-parent --no-renames --name-only` over the docs root and maps each path to the committer date (ISO 8601 with offset) of the newest commit that changed it.
  An untracked file has no entry, and neither does a file whose newest commit in a shallow clone is the shallow boundary, since git sees every file there as added.
  Outside a git work tree it returns `undefined`.
  Rename detection is off, so the walk reads commits and trees only and works in a blob-less clone without fetching anything.
- `readGitFileHistory` lists the commits that changed one file on a line, newest first along first parents, with each one's blob, and stops at a shallow boundary.
  Its `read` returns blobs' text, fetching any a blob-less clone lacks from the promisor remote in one request.
  With `lastModified: true` and `apiDocument` set, both providers put the API document's history on `DocSource.apiDocumentHistory`; the git-refs provider reads it from the shared clone, which outlives the version's worktree.
- Manifest validation lives in `@coder/docs-config` (`parseManifest`),
  next to the `Manifest` contract it enforces;
  this package re-exports it for backward compatibility and stays pure acquisition.
- `local-tree` (`createLocalTreeProvider`) serves a single docs tree already on disk: the bundled case (offline export and in-product docs), which never touches git or the network.
- `git-refs` (`createGitRefsProvider`) clones the content repo once into a cache directory and loads each version from a detached worktree checked out at its `ref`.
  A branch ref is a preview and a tag ref is a release; both are git refs, so one provider covers branches and tags.
  A full clone keeps the history and every ref available.
  `createGitRefsProvider` takes an explicit version list from deploy config, which remains the override path for previews.
  `createGitRefsProviderFromContent` instead reads the list from `versions.json` on the content repo's default branch (`<docsPath>/versions.json` unless `versionsFile` says otherwise), making the content repo authoritative.
  Publishing or hiding a docs version is a content PR, not a deploy config change.
  A missing or malformed `versions.json` fails the build loudly, naming the resolved path and ref.
  When `repo` is an `https` URL carrying `user:token@` credentials, they are sent as an `Authorization` header on each git request to the remote.
  They are never written to the clone's `.git/config`, so they don't persist at rest in the cache.
  The header is supplied per invocation via `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0`, which requires git 2.31 or newer.

Both providers implement the same `VersionsProvider` interface, so a static-export build (offline, in-product) and a server build (the public site) consume them identically.
Per-version redirect data rides along on the `DocSource`; resolving it across versions is engine behavior handled separately.

## Develop

```sh
pnpm --filter @coder/docs-sources build      # tsc -> dist/
pnpm --filter @coder/docs-sources typecheck  # tsc --noEmit
pnpm --filter @coder/docs-sources test       # node --test via tsx
```
