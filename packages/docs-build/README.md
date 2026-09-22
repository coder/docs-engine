# @coder/docs-build

The docs sync: `syncDocSource` materializes one version's `DocSource` (the raw files, manifest, and images a `@coder/docs-sources` provider returns) onto disk as a Fumadocs content tree.

Per manifest page it writes Markdown with an injected frontmatter `title`/`description`, the leading H1 stripped, inter-doc `.md` links rewritten to their routes (prefixed by an optional `baseUrl` per version), and image links pointed at their served paths.
It also writes a per-directory `meta.json` ordering derived from the manifest, and copies every image under `publicDir` (unless `imageRemote` serves them remotely).
Only pages named by the manifest are emitted, so the generated sidebar mirrors `manifest.json` exactly.

With a `sourceLink` resolver the page's own repo-relative path is recorded as `source_url` frontmatter, which is what the rendered page links to as "Open in GitHub"; the route mapping renames files, so nothing downstream can reconstruct that path.

A source page's `premium_callout` frontmatter (Markdown, non-empty, at most 1000 characters) passes straight through to the written page's frontmatter.
So does its `toc_depth` (an integer from 2 to 6, the deepest heading level the rendered page's "On this page" list shows); any other value fails the sync strictly, naming the file, since the page schema would reject it at the Next build with an error that cannot.
Every `data-feature` flag a page names is also written to the page's frontmatter as `experiments: {"<flag>": "<display name>"}`, resolved against the version's `DocSource.experiments`.
When the version has an `experiments` list, an unknown `data-feature` flag fails the sync strictly, the same as a dead link.
When the version has no `experiments` list at all (a ref that predates `docs/experiments.json`), flag validation is skipped for that sync with a single logged warning, and `SyncResult.experimentsValidated` is `false`.

The pure logic (routing, string transforms, meta ordering) lives in `@coder/docs-transforms`; this package is the I/O orchestration around it.
One call materializes one version, so multi-version routing builds one Fumadocs source per synced directory.

Offline exports keep external links as-is by decision: dead in the air gap but honest about where the content lives (refer to DOCS-777).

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
