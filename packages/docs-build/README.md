# @coder/docs-build

The docs sync: `syncDocSource` materializes one version's `DocSource` (the raw files, manifest, and images a `@coder/docs-sources` provider returns) onto disk as a Fumadocs content tree.

Per manifest page it writes Markdown with an injected frontmatter `title`/`description`, the leading H1 stripped, inter-doc `.md` links rewritten to their routes (prefixed by an optional `baseUrl` per version), and image links pointed at their served paths.
It also writes a per-directory `meta.json` ordering derived from the manifest, and copies every image under `publicDir` (unless `imageRemote` serves them remotely).
Each copied image's intrinsic size comes back on `SyncResult.imageSizes`, keyed by served path, for the MDX pipeline's `imageSizes` option.
Only pages named by the manifest are emitted, so the generated sidebar mirrors `manifest.json` exactly.
When the `DocSource` carries `lastModified` dates, `SyncResult.lastModified` maps each written page's route to the newest date among its own file and every file it includes; a page with any undated source is left out.
`applyOpenApiReference` dates the REST API pages it generates when the source carries `apiDocumentHistory`: each page from the newest commit after which its fingerprint matches the current one (`apps/docs/README.md`, "Sitemap").
A generated page never keeps the date of the Markdown file it replaces.

With a `sourceLink` resolver the page's own source file is recorded as `source_url` frontmatter (the resolver's URL) and `source_path` (the repo-relative path it was given), which the rendered page turns into its "Edit on GitHub" link; the route mapping renames files, so nothing downstream can reconstruct that path.
The path is what lets a renderer split the URL at its ref when the ref holds a slash, such as `release/2.36`.

A source page's `premium_callout` frontmatter (Markdown, non-empty, at most 1000 characters) passes straight through to the written page's frontmatter.
So does its `toc_depth` (an integer from 2 to 6, the deepest heading level the rendered page's "On this page" list shows); any other value fails the sync strictly, naming the file, since the page schema would reject it at the Next build with an error that cannot.
Every `data-feature` flag a page names is also written to the page's frontmatter as `experiments: {"<flag>": "<display name>"}`, resolved against the version's `DocSource.experiments`.
When the version has an `experiments` list, an unknown `data-feature` flag fails the sync strictly, the same as a dead link.
When the version has no `experiments` list at all (a ref that predates `docs/experiments.json`), flag validation is skipped for that sync with a single logged warning, and `SyncResult.experimentsValidated` is `false`.

## Shared content with includes

A page pulls in another Markdown file with an include line:

```md
1. Install the CLI:

   <include>../_includes/install-cli.md</include>
```

The sync replaces that line with the file's content before anything else runs, so headings, links, images, conditional-content markers, and every later transform treat the included text as part of the page.
The expanded text is what the page, its Markdown twin, and `llms-full.txt` carry.
The page's `source_url` still names the including page, since that is the file that holds the include.

- The include is a line on its own holding exactly `<include>path</include>`; leading whitespace is kept on every included line, so an include inside a list item stays in the item.
- The path is relative to the file the include is written in, like a Markdown link, and must name a `.md` file inside the synced `docs/` tree: no leading `/`, no scheme, no backslash, and no `..` that climbs out of `docs/`.
- Includes resolve against the files the provider loaded for that version, never the filesystem, and the provider loads regular files only, so a symlink cannot point an include outside the tree.
- Included files may include others, up to 8 deep; a cycle is an error.
- An expanded page may reach 50,000 lines and 8 MiB, counting every included line with the indentation and link rebasing it gains; an include that would cross either limit is an error at its own line.
- An included file's own frontmatter is dropped, and its relative links and images are rebased so they resolve from the including page.
- A file used only as an include should stay out of `manifest.json` (for example under `docs/_includes/`), since only manifest pages are published.

An include that cannot be expanded fails the sync in strict mode, naming the file, line, and reason; with `strict: false` it is reported in `SyncResult.issues.unresolvedIncludes` and its line is blanked.
An `<include>` in any other shape (inline in a paragraph, with attributes, split across lines) is never read: it is reported in `issues.includeElements` and stripped.
A defect found inside included text is reported at the included file's own line, with `via` naming the page that published it.

## Syncing another source beside the corpus

A second source, such as the code-server docs under `code-server/`, is synced by its own `syncDocSource` call into a subdirectory of the same collection.

- `extraReservedRoutes` reserves routes, relative to `baseUrl`, that the call's corpus must not use, such as `["code-server"]` on the coder/coder call.
  A page or asset at or under one fails the sync like a page at `api/search` does, and a single file such as `code-server/llms.txt` can be reserved the same way.
- `selfUrlPrefixes` lists the absolute URLs a source publishes its own pages under, such as `https://coder.com/docs/code-server/latest`.
  A link under one is rewritten to the page route it names, under `baseUrl`, so it stays inside the build and is checked like a relative link: a route the source has no page for is an unmapped link.
  The longest prefix wins, a prefix matches whole path segments only, and the bare prefix names the root page.
- `nestFromManifest` builds the sidebar from the manifest's nesting for a flat `docs/` folder, whose hierarchy lives only in `manifest.json`.
  Each page with children gets a folder holding only a `meta.json`, whose `pagesIndex` and `pages` reach back to the flat pages with `../`, so Fumadocs nests the sidebar while every URL stays flat (`/code-server/npm`, not `/code-server/install/npm`).
  A grouping node with no page lists its children in its place, and a corpus with any page in a subdirectory is refused.
- `sourceLink` already sends a source's `../` links out of `docs/` to its own repository, so it needs nothing new.

The pure logic (routing, string transforms, meta ordering) lives in `@coder/docs-transforms`; this package is the I/O orchestration around it.
One call materializes one version, so multi-version routing builds one Fumadocs source per synced directory.

Offline exports keep external links as-is by decision: dead in the air gap but honest about where the content lives.

Validation runs before anything is written: in strict mode (the default) a dead link, a broken image, a route collision, or a stale manifest entry throws `DocSyncError` and leaves the previous output untouched.
With `strict: false` the same defects are reported on the returned `SyncResult.issues` instead.

```tsx
import { createGitRefsProvider } from "@coder/docs-sources";
import { syncDocSource } from "@coder/docs-build";

const provider = createGitRefsProvider({ repo, versions, cacheDir });
const source = await provider.loadVersion(version);
await syncDocSource(source, {
  contentDir: "content/docs",
  publicDir: "public",
  baseUrl: versionBaseUrl(version), // from @coder/docs-next
});
```
