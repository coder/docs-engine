# @coder/docs-site

The public docs site preview: a multi-version Next.js static export consuming the `@coder/*` engine packages end to end.
The `latest` (mainline) release serves at the site root and every other version lives under its version segment (`v2.36` for a line, `@v2.36.4` for a tag, `@main`), with the version switcher in the sidebar.

## How it builds

`pnpm build` runs three steps (under turbo, `sync` is its own task that runs first).

1. `scripts/sync-docs.mjs` loads every version in `lib/versions.ts` from one cached git clone and materializes each with `syncDocSource` into `content/<id>` (links prefixed by `versionBaseUrl`), sharing one `public/` for images; then `fumadocs-mdx` generates `.source/`.
   It also writes `.generated/slug-manifest.json`, every version's page routes, which `lib/sources.ts` uses to resolve same-page version-switch targets.
2. `scripts/build-versions.mjs` runs `next build` once per version with every other version's `content/<id>` and `public/` moved aside, so each pass compiles one version's content and exports only its pages (the root for `latest`, `@<id>/…` otherwise).
   One version at a time peaks near 6 GB; the monolithic build of all versions needs more than 8 GB and is OOM-killed on a standard Vercel machine.
3. The first pass (in latest-last order) is renamed directly into `out/` and the remaining passes are overlaid onto it, so the root files every pass emits (`404.html`, the search index) ship from the latest version, and `public/` is copied in once.
   `404.html` and `_not-found/index.html` are `app/not-found.tsx`: the shared `NotFoundPage` inside the docs shell of the version that pass serves (`lib/versioned-shell.tsx`, the same shell the catch-all layout renders), so the multi-version build's 404 carries the mainline's sidebar and an archived build's carries its own.
   Next renders the root `not-found.tsx` into the root boundary of every page, so each page's HTML and navigation payload also carry the not-found tree (about 2.5 KB per page on the fixture; the sidebar tree itself is shared by reference within a payload) and the root segment ships as its own `__next._index.txt` prefetch file instead of being inlined into its child.

`pnpm test:e2e` builds the offline fixture both ways and asserts the stitched site matches the monolithic export.

The public site is not this build: every version is published to the Blob archive on its own ("Single-version builds and the publisher" below), and the router serves it.

## Choosing the corpus

| Environment | Corpus                                                                             |
| ----------- | ---------------------------------------------------------------------------------- |
| `DOCS_REPO` | A git URL or path; a local coder/coder clone is fastest.                           |
| unset       | A generated three-ref fixture git repo, so CI and fresh clones build offline.      |

```sh
DOCS_REPO=~/git/coder/coder pnpm build   # the real corpus, six versions
pnpm build                               # the fixture (offline, what CI runs)
```

The version list is deploy config in `lib/versions.ts`, the sanctioned override path until coder/coder ships `docs/versions.json`.
Adding a version means one entry there plus a collection slot in `source.config.ts`.
A Vercel preview deployment (`VERCEL_ENV=preview`) builds only the latest release and `main`; production and local builds keep the full list.

## The code-server docs

With `DOCS_CODE_SERVER_ROOT` set to a code-server `docs/` tree on disk, the sync adds those docs to the latest version as a second source, under `/code-server`.
`DOCS_CODE_SERVER_REF` names the ref that checkout is at (default `main`), and `DOCS_CODE_SERVER_REPO` its GitHub repository (default `https://github.com/coder/code-server`); both only shape the source links, and a repository that is not on GitHub is refused.
Unset, nothing changes.
Other versions never carry them, and a build with no latest version refuses the variable.
A publish of any other line fails with the variable set, so `publish-version.yml` sets the three variables only for the latest line's publish, from the pin below.
It checks out a reviewed commit of code-server, not its `main`: the tree builds with the latest version's strictness, so a defect pushed to code-server's docs would otherwise block the next Coder publish.

The Coder corpus reserves `code-server`, so a Coder page or asset at that route fails the sync instead of colliding with it.
The code-server tree syncs with the latest version's strictness, a sidebar nested from its `manifest.json` while its URLs stay flat, and its own `coder.com/docs/code-server/...` links, `/latest/` included, mapped to routes.
Its pages join the version's slug manifest, sitemap, search index and Markdown twins, because they are pages of that version's collection.
`llms.txt` carries them with the Coder pages rather than in a file of their own.
The code-server checkout needs its git history for the sitemap's last-modified dates.
`fixtures/code-server` holds the real markup the tests sync, and the `a11y` job builds the fixture site with it.

The sidebar has a product switcher, above the version switcher, wherever a version holds the code-server pages.
`productRootsPlugin` in `lib/sources.ts` makes the code-server folder a Fumadocs root folder, so the sidebar, breadcrumbs and previous and next links stay inside the product the reader is in.
The Coder tree is left as it was, and URLs do not change.
A code-server page has no version switcher and no beta banner, since code-server's docs are not versioned with Coder's, and its title ends `| code-server Docs`.
A version without the pages has no root folder and so no switcher.
For the switcher and the sidebar, a further product needs only its sync and one entry in `ROUTED_PRODUCTS` in `@coder/docs-config`.

### The code-server pin

`code-server-docs.json` pins the code-server docs the mainline publishes: `repo`, a GitHub `owner/name`, and `ref`, a full lowercase commit sha.
`scripts/publish/code-server-pin.mjs` refuses any other shape, and its test reads the committed file.
The `code-server pin` job in `ci.yml` then checks out the pinned commit with the publish's checkout inputs, fails if that commit can't be fetched or isn't reachable from code-server's `main`, and syncs its `docs/` strictly as the mainline's code-server source, so a bad bump fails CI rather than the publish after merge.
That sync uses the fixture corpus for the Coder side, so a defect in coder/coder can't fail it, and it doesn't check the code-server routes against the real Coder corpus; the publish does.
For the mainline only, the `build` job reads the pin before any content is on disk, checks out that commit's `docs/` with its history, and passes it to the sync as `DOCS_CODE_SERVER_ROOT`, `DOCS_CODE_SERVER_REF` and `DOCS_CODE_SERVER_REPO`.
The pinned sha is the ref the source links name, and "Edit on GitHub" points at `main` instead, because GitHub cannot edit a file at a commit.

Bump the pin in a reviewed pull request: set `ref` to a code-server commit whose docs you have checked, for example the head of its `main`.
Nothing bumps it automatically, because a pull request opened with the job token would not run CI.
Once it merges, the push to `main` runs `republish-lines.yml` with `scope: supported` (see "Republish and backfill"), because the pin file is under `apps/docs/`.
Only the mainline carries the code-server docs, so the other lines rebuild to the same output.
The same reconciler compares the pinned commit's `docs/` tree with code-server's `main` by the content id it uses for a release line, and while they differ it keeps a separate issue open, labelled `code-server-pin-behind`, and closes it once they match.
A pinned commit that can't be fetched counts as behind, and the issue says it couldn't be compared rather than that the docs differ.
That issue is a report only: the reconciler never bumps the pin or publishes for it, a code-server commit outside `docs/` does not count, and a pin that is behind never keeps the "Docs archive drift" issue open.
The comparison runs after the dispatch, so a code-server failure turns the run red without holding back a coder/coder publish.

## Strictness

The living refs (the latest release and the development branch) sync strict: any content defect fails the build.
Historical releases cannot be patched, so they sync leniently, with every defect printed in the build log (v2.36.4 carries one dead style-guide link, for example).
A lenient release also parses its `manifest.json` leniently: a malformed sidebar entry is dropped and printed as `invalidManifestNodes` instead of failing the build.
The policy is `resolveVersionPipeline` in `@coder/docs-config`, and a version's `pipeline` field overrides it.

The `historical-sync` workflow syncs the newest tag on the oldest supported line (the reconciler's support-matrix floor) every day, so an engine change that breaks historical content fails there before a publish does.
It runs on a schedule or by hand, not on pull requests, because the floor is read from the publishing manifest.

## Markdown twins and llms.txt

Every page is also served as Markdown, and every version root carries the two `llms.txt` files.

| Output                | URL                            | Content type                   |
| --------------------- | ------------------------------ | ------------------------------ |
| A page's twin         | `<page URL>.md`                | `text/markdown; charset=utf-8` |
| A version root's twin | `<version base>/index.md`      | `text/markdown; charset=utf-8` |
| The page index        | `<version base>/llms.txt`      | `text/plain; charset=utf-8`    |
| Every page, inlined   | `<version base>/llms-full.txt` | `text/plain; charset=utf-8`    |

A twin is addressed exactly as its page is, with `.md` appended: `/docs/admin/users` is served as Markdown at `/docs/admin/users.md`, and the version root `/docs/v2.36` at `/docs/v2.36/index.md`.
That is coder.com's own convention for Markdown-for-agents copies, so a reader who knows one site knows the other.

`<version base>` is the site's base path plus the version's own prefix: `/docs/llms.txt` for the mainline, `/docs/v2.36/llms.txt` for v2.36.
The version prefix comes first, so the router resolves the version from the leading segment and reads the file from that version's own archive prefix.

The twin is the page's processed Markdown, sliced from the authored source (`postprocess: { includeProcessedMarkdown: true }` on each docs collection), under a `# <title>` heading.

No route can serve a twin at its page's URL: `app/llms.mdx/[...slug]/route.ts` and the page catch-all resolve the same paths, and a route segment cannot match on a file extension.
So the routes generate the twins into `llms.mdx/`, the staging directory, and every build ends by relocating them — `finishExport` in `scripts/archive-layout-helpers.mjs`, which also drops an absent product's llms files, run by the stitch, by the offline build, and by the monolithic export the parity check compares against; `layoutPlan` maps the same destinations, so `_publish.json` records the keys the router reads.
The staged path carries the extension for the same reason the served one does: a static export writes one file per route, so `/llms.mdx/admin` and `/llms.mdx/admin/users` would otherwise need `admin` to be both a file and a directory.
Nothing published anywhere keeps the `llms.mdx/` directory, which both e2e checks assert.

Both are plain text, never HTML, always with `X-Content-Type-Options: nosniff`: they are compiled from the untrusted corpus, so the threat model allows only the sanitized HTML pipeline or plain text (`packages/docs-transforms/README.md`, "Security: the corpus is untrusted").
That section also records what these outputs do **not** do: the snapshot predates the sanitize stage, so a twin carries the corpus's raw HTML as authored.
`scripts/archive-layout-helpers.mjs` pins the pair for the published archive, and `vercel.json` pins it for a Vercel deployment of the export (every `.md` path, since a twin is the only one either export holds).

Every URL inside a twin carries the site's base path, which the docs collection passes to `createCoderMdxOptions` in `source.config.ts`.
Next applies its own `basePath` to the links a page renders; this snapshot never passes through that, so without it every link in every twin would point outside the deployment.
The one exception is a link written inside a raw `<details>` block, whose body reaches the snapshot as text rather than as a link node: it keeps the form the corpus wrote (2 of 5,818 links in the current corpus).
`processedMarkdownOptions` turns off Fumadocs' `[#id]` suffix on twin headings, which is Fumadocs-only syntax that plain-Markdown readers see as noise.
That is the same remark-phase boundary the threat-model note below describes.

Each page also carries `<link rel="alternate" type="text/markdown">` to its twin, and shows fumadocs' **Copy Markdown** button and our **Open** dropdown to the right of the description, in the same row (they drop beneath it on a narrow viewport), both pointed at the same URL.
The button fetches the URL and the dropdown links to it, so a root-relative URL is enough and no hostname is ever baked into the build; the dropdown's "Open in <assistant>" links carry the page's own URL, which `ViewOptions` reads from `window.location` in the browser (fumadocs' own popover derives it from the router pathname, which omits a Next `basePath`).

A build emits only the versions it compiled, so the routes are safe under the per-version build: the exceptions are the root version's files, which every pass emits (`latest` is stitched last, the ordering the search index already relies on) and the root version's `@<id>` alias, which the router accepts as a second address for the site root.
The alias copies are dropped from both outputs — by `layoutPlan` in the publisher's archive layout and by the stitch itself — so neither output serves a duplicate of the root files under a prefix whose page URLs 404.

## Known preview limitations

Each of these is an open decision.

- Search indexes the latest version only.
- No cross-version redirect fallback when a page moves between versions.

## Previewing through a proxy or on mobile

Previewing this app through the Coder workspace-app proxy, or on a mobile device, must use the static export (`pnpm build`, then serve the `out/` directory) rather than `pnpm dev`.
Next's Turbopack dev server evaluates every module with `eval()` as part of loading it (confirmed against the pinned Next 16.3.4 by inspecting a served dev chunk), and the proxy's Content-Security-Policy has no `'unsafe-eval'` in `script-src`, so the browser blocks that call and the page never hydrates.
The static export contains no `eval`, and `pnpm --filter @coder/docs-site csp:check` already verifies the export renders correctly under that same CSP.

## Single-version builds and the publisher

Besides the multi-version stitched build above, `apps/docs` can also build exactly one coder/coder ref per run.
This is the mode the public site is built in: the per-version publisher uses it to fill the private Blob archive described in `ARCHITECTURE.md`, under "Public docs site".

### Environment contract

| Variable                 | Example                            | Meaning                                                                          |
| ------------------------ | ---------------------------------- | -------------------------------------------------------------------------------- |
| `DOCS_VERSION_ID`        | `2.36`, `2.36.4`, `main`           | The version id; presence selects single-version mode.                            |
| `DOCS_VERSION_LABEL`     | `v2.36`                            | Picker label; defaults to `v<id>` for lines and tags, `main` for main.           |
| `DOCS_VERSION_REF`       | `release/2.36`                     | The coder/coder ref, recorded for source links.                                  |
| `DOCS_VERSION_CHANNEL`   | `stable`                           | Optional; one of the `DocVersion` channels.                                      |
| `DOCS_VERSION_ROOT`      | `1`                                | Set only for the mainline line: built at the root (`latest: true`).              |
| `DOCS_BASE_PATH`         | `/docs`                            | Optional Next `basePath`; empty means none.                                      |
| `DOCS_ROOT`              | `/work/content/docs`               | The docs tree to sync.                                                           |
| `DOCS_SOURCE_REPO`       | `https://github.com/coder/coder`   | Repository for "edit this page" source links.                                    |
| `DOCS_ENGINE_SHA`        | 40-hex                             | The docs-engine commit doing the build.                                          |
| `DOCS_PUBLISH`           | `1`                                | Set only by the publisher; see "The corpus guard" below.                         |
| `DOCS_OG_IMAGE_ENDPOINT` | `https://coder.com/api/dynamic-og` | Optional; the social-card image generator; see "Social cards" below.             |
| `DOCS_SITE_URL`          | `https://coder.com/docs`           | Optional; the public origin plus base path, for `og:url` and the canonical link. |
| `DOCS_HOME_URL`          | `https://coder.com/`               | Optional; the main site the sidebar footer links back to.                        |
| `DOCS_ANALYTICS`         | `1`                                | Optional; loads coder.com's consent manager and tag manager; see "Analytics".    |
| `DOCS_OPENAPI`           | `0`                                | Optional; `0`, `false`, `off` or `no` keeps the Markdown REST API reference.     |

A local single-version build, against a real coder/coder clone:

```sh
DOCS_VERSION_ID=2.36 DOCS_VERSION_LABEL=v2.36 DOCS_VERSION_REF=release/2.36 DOCS_VERSION_CHANNEL=stable \
DOCS_ROOT=~/git/coder/coder/docs DOCS_SOURCE_REPO=https://github.com/coder/coder DOCS_ENGINE_SHA=$(git rev-parse HEAD) \
pnpm build
```

Turborepo's default strict env mode strips any variable a task does not declare in its own `env` array in `turbo.json`.
Every task the publisher's `pnpm turbo run build --filter=@coder/docs-site` touches (`sync`, `@coder/docs-site#build`) must declare all nine `DOCS_VERSION_*`/`DOCS_BASE_PATH`/`DOCS_SOURCE_REPO`/`DOCS_ENGINE_SHA`/`DOCS_PUBLISH` variables, or the publisher silently builds the wrong corpus with no failing step.
The build task declares the two social-card variables for the same reason: stripped, they take the preview image off every published page with nothing failing.
`DOCS_HOME_URL` is declared there too; stripped, the published pages would lose their link back to the main site the same silent way.
`DOCS_ANALYTICS` is declared for the same reason.
`DOCS_OPENAPI`, the switch that rolls the REST API reference back to Markdown, is declared on `sync`, the only task that reads it; stripped, the rollback would do nothing.
Any value other than the off and on spellings (`1`, `true`, `on`, `yes` or empty) fails the sync, so a mistyped rollback never ships the new reference silently.

### The corpus guard

The publisher sets `DOCS_PUBLISH=1`.
`apps/docs/scripts/single-version.mjs`'s `assertPublishInputs` checks that flag against `DOCS_VERSION_ID`, `DOCS_ROOT`, and `DOCS_SOURCE_REPO`, and throws if any is missing.
A `turbo.json` regression that strips one of those variables therefore fails the build loudly, instead of silently shipping the multi-version fixture corpus, or a page missing its edit-this-page link, as the requested published version.
The one exception is `DOCS_PUBLISH` itself: a regression that strips the whole list also strips the switch that arms this guard, so the guard stays silent.
That case is caught one step later by `archive:layout`, which runs outside turbo with the full job environment and refuses to lay out a build whose slug manifest holds more than the one requested version.
So the build-time guard covers a missing single variable, and the layout step covers a missing list.
A local build never sets `DOCS_PUBLISH`, so a developer never has to supply the full single-version environment just to run `pnpm build`.

### Publisher scripts

| Script              | Does                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| `publish:plan`      | Turns a coder/coder ref into the publish plan: kind, id, label, root, mainline, support.                 |
| `publish:items`     | Turns a plan plus the built prefix, sha, and engine commit into a manifest items file.                   |
| `publish:upload`    | Uploads a laid-out export to `versions/<id>/<sha>/` in the archive store, immutable for a year.          |
| `publish:verify`    | Reads the uploaded objects back and checks them against the publish index.                               |
| `publish:mirror`    | Assembles `/versions.json` from the manifest and republishes it to the public mirror store.              |
| `publish:cleanup`   | Deletes archive prefixes the manifest no longer references, after a seven-day grace period; never a tag. |
| `publish:reconcile` | Compares coder/coder's refs against the manifest and classifies drift.                                   |
| `publish:rollback`  | Snapshots the manifest items a publish is about to overwrite, so a failed post-write check can restore them. |
| `publish:smoke`     | Asks the public site for the version just published and fails until the router serves it.               |

### The publisher's order of operations

`publish-version.yml` runs one coder/coder ref end to end, in two jobs, split so the job that compiles untrusted `coder/coder` content never holds a write-scoped secret.

`build` carries no `environment:` and holds no secret beyond the job token.
It first compiles the engine's workspace packages from its engine-only checkout, records a digest of every `packages/*/dist` file as a step output, and uploads those `dist/` directories as a workflow artifact, all before any untrusted content is on disk.
It then resolves the ref to a commit, checks out `docs/` sparsely at that commit (and, for the mainline, code-server's `docs/` at the pinned commit; see "The code-server pin"), runs the engine's `next build` and `archive:layout` over it, and uploads the laid-out export as a second, plain workflow artifact — content only, never `plan.json` or anything else that decides what the manifest write will say.

`build` neither restores nor saves any `actions/cache` entry.
Code that runs during `next build` shares a runner user and the cache service token with the actions that follow it, so it could write an entry under any key in the repository's default scope, and every later job that restores a matching key would then trust it.
The build starts with a cold Turbopack cache for that reason, and the CI workflow keeps no cache that a job executes from (no Turbo, actionlint or Playwright cache).
`build-versions.mjs` still keeps `.next/cache` across a single-version build, and a multi-version build starts every pass cold.

Before either, a secret-free `check` job chooses the site (see "Publishing sites" below) and hands its base path, site URL, analytics flag and environment to the other two as job outputs.

`publish` needs `build` and is bound to the chosen site's environment (`docs-publish-docs` for `docs`), where every write-scoped secret lives.
It checks out only the engine, never the untrusted content, at the workflow's own commit, and regenerates the plan itself from that checkout rather than trusting a copy that sat on disk in `build` while `next build` ran over untrusted input in that same job.
Instead of compiling the workspace packages a second time at the same commit, it restores `build`'s packages artifact and refuses to continue unless the restored files hash to the digest `build` recorded before its content checkout.
That digest is trusted for the same reason `build`'s `kind`, `id`, and `root` outputs are: the Actions service captures a step's outputs when the step completes, so nothing a later step does on disk can change them, and a malicious page rewriting `packages/*/dist` during `next build` produces a mismatch, not a publish.
The packages are restored before `pnpm install`, so the install finds `packages/docs-manifest/dist/cli.js` and links the `docs-manifest` bin instead of warning that it cannot.
In order, it then: downloads `build`'s content artifact; for a tag, stops if `tag_<id>` is already in the manifest, since a tag is published once (a tag that turns out to be already published still pays for one wasted `build` job, because `build` has no way to check the manifest before it runs); reads the previous mainline, when this publish is about to move the mainline; uploads every file to `versions/<id>/<sha>/` (sixteen puts at a time unless `vars.DOCS_UPLOAD_CONCURRENCY` says otherwise), always allowing overwrite so a retry after any failure is safe; reads the upload back and compares hashes against what was uploaded; snapshots the manifest items the write is about to overwrite; writes the manifest in one `PATCH`; checks that the public site serves the new version and restores the snapshot if it does not; refreshes the public mirror; prunes unreferenced archive prefixes; and, only when the mainline moved, dispatches a republish of the previous mainline line under its own prefix.

The manifest write is the last step a reader can reach: nothing a reader can see changes until the read-back verification above it has already proven the new prefix is intact, so a reader never sees a half-uploaded version and a failed run never corrupts anything already live.

The post-write check exists because the first archive-backed publish passed every earlier step and then served 500 on every page: the archive was complete and verified, and the router's archive path had never carried real traffic.
`publish:smoke` requests the version root, its bare form (no trailing slash), and one bare page through coder.com, each with a cache-busting query, and, for the mainline, `sitemap.xml` too.
While coder.com does not serve a site yet, the site environment's `DOCS_SMOKE_URL` variable sends those requests to the site's router host instead (`--serve-url`); the step refuses a smoke URL whose path is not the site's base path.
It passes only when two consecutive rounds answer 200 after the router's one-minute manifest cache has had time to refresh, following any redirect coder.com adds: `text/html` for each page, and `application/xml` for the sitemap, whose body must parse and list at least one `<loc>`, every one the site URL itself or under it.
On failure the run restores the store to its state before the write (`publish:rollback` snapshotted every key the write touches: its previous value, or `null` for a key the store did not hold, which the CLI writes as a delete) and fails, so readers see the previous state within about two minutes (the router refreshes its manifest once a minute, and the edge keeps a page copy for another) and the mirror is never refreshed with the bad one.
On the very first publish that previous state is an empty store, which is what readers had; the version's archive prefix stays for inspection until cleanup's grace period.

### What read-back verification proves

`publish:verify` is a consistency and liveness gate, not an integrity check.
A green run proves three things: every object it reads back hashes to exactly what `_publish.json` says was uploaded, this version's build output landed under the asset prefix the plan implies, and, for the mainline, `sitemap.xml` is indexed and lists at least one page.
The objects it reads back include `_redirects.json`, which the index must list, so a prefix without one fails even when the version has no rules.
A mainline build that lost `DOCS_SITE_URL` still writes a sitemap, but an empty one, so verify reads it back and fails before the manifest write.
It reads back a few keys (`_publish.json`, the version root, the search index, `_redirects.json` and the sitemap), not the whole prefix, so it is a spot check rather than a survey.
Completeness comes from a different guarantee: `upload.mjs` throws on the first object that fails to upload, and writes `_publish.json` last, so the index existing means every object above it was uploaded.
It proves nothing about whether the content is trustworthy.
`_publish.json` is written by the `build` job, which compiles untrusted `coder/coder` sources, so its hashes attest only to what that job built.
The published pages are attacker-authored documentation, and serving them under their own archive prefix, behind the router, is the design.
What the publisher does guarantee is that no value the build job chose reaches a response header: the archive prefix is asserted to be `versions/<id>/<sha>` with a 40-hex sha before any read or write, and each object's content type is recomputed from its own key at upload time rather than read out of the index.

### Publishing sites

The publisher writes to one public site at a time.
`scripts/publish/sites.mjs` is the table of sites, checked in so a change to one is a reviewed PR:

| Site   | Base path | Site URL                 | Router URL                             | Environment         | Read environment | Analytics |
| ------ | --------- | ------------------------ | -------------------------------------- | ------------------- | ---------------- | --------- |
| `docs` | `/docs`   | `https://coder.com/docs` | `https://coder-docs.coderite.app/docs` | `docs-publish-docs` | `docs-read-docs` | on        |

A run's site is the `site` input of `publish-version.yml`, `republish-lines.yml` or `backfill-versions.yml` when one is given, else the repository variable `DOCS_PUBLISH_SITE`, else `docs`.
An unknown site from either source fails the run; it never falls back to another site.
The retired `beta` site (`/beta-docs`) is no longer in the table, so naming it fails the run too.
The coder/coder triggers send no `site`, so they publish to whatever `DOCS_PUBLISH_SITE` names, and the daily reconciler follows the same variable.
Each site has its own router, Global Config store, archive and mirror Blob stores and GitHub environments, because the base path is baked into every page and asset.
The `docs` router is the `coder-docs` project, whose production deployment serves `apps/router`.
The run name is `Publish <ref> (<site>)`, and the concurrency group is per site and ref, so publishing a ref to one site never cancels a publish of it to another.

`DOCS_SMOKE_URL` is an optional variable of a site's environment: the origin plus base path the post-publish smoke check requests pages from, when that is not the site URL.
Set it to the site's router URL while coder.com does not serve the site yet, and delete it once coder.com does.

#### Standing up the `docs` site

This is the record of how the `docs` site was stood up beside the retired `beta` site, kept as the recipe for any later site.
Every step below is done; the steps marked admin needed a repository admin.
`codercom` is the Vercel team slug.
No new Vercel project is created: the existing `coder-docs` project becomes the `/docs` router.
Its git builds of `apps/docs` stopped when its root directory changed, so docs-site PR previews deploy from `.github/workflows/docs-pr-preview.yml` as prebuilt, login-protected previews on `coder-docs`.

1. Done: the manifest store is the Global Config `docs-versions-new`, created with:

   ```sh
   export VERCEL_TOKEN=... VERCEL_TEAM_ID=team_...
   pnpm --filter @coder/docs-manifest manifest create --slug docs-versions-new
   ```

2. Done: the Blob stores are `docs-versions-archive-docs` (**private**) and `docs-versions-mirror-docs` (**public**), created in the dashboard (Storage → Create Database → Blob).
   `docs-versions-new` is connected to `coder-docs` as `DOCS_VERSIONS_GLOBAL_CONFIG`, and `docs-versions-archive-docs` to `coder-docs` with the prefix `BLOB`, which gives it `BLOB_READ_WRITE_TOKEN`.
   On `docs-publish-tokens`, the archive store is connected with the prefix `DVA`, which gives `DVA_READ_WRITE_TOKEN`, and the mirror store with the prefix `DOCS_MIRROR`, which gives `DOCS_MIRROR_READ_WRITE_TOKEN`; read both with `vercel env pull` from a directory linked to that project.
   Connecting a Blob store in the dashboard gave only the `*_STORE_ID` and `*_WEBHOOK_PUBLIC_KEY` variables; the `*_READ_WRITE_TOKEN` variables came from the REST API, `POST /v1/storage/stores/<store id>/connections` with an `envVarPrefix`, so connect a store that way when its token is needed.
3. Create a Vercel access token named `docs-publish-docs` for the manifest writes in the dashboard, under Account Settings → Tokens with the scope `codercom`; `vercel tokens create` refuses with "Cannot create tokens for this app".
4. Done: `coder-docs` points at the router.
   Its Root Directory is `apps/router`, `ROUTER_BASE_PATH` is `/docs` for production and preview, `DOCS_ANALYTICS` is `1` for production, and `DOCS_BASE_PATH` is removed; the router reads `ROUTER_BASE_PATH`, `DOCS_ANALYTICS`, `DOCS_VERSIONS_GLOBAL_CONFIG` and, optionally, `DOCS_GITHUB_TOKEN`.
   Its first production deploy is done, and `https://coder-docs.coderite.app/docs/versions.json` answers an empty manifest.
   Settings → Deployment Protection is "Standard protection", so `coder-docs.coderite.app` is public and every preview stays behind login; changing it needs a Vercel admin.
   The post-publish smoke check sends no bypass secret, so no publish to `docs` could pass, and the backfill had to wait, until protection was Standard.
5. Admin: create the environment, restricted to `main`, with no required reviewers:

   ```sh
   gh api -X PUT repos/coder/docs-engine/environments/docs-publish-docs -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true' > env.json
   gh api -X POST repos/coder/docs-engine/environments/docs-publish-docs/deployment-branch-policies -f name=main -f type=branch > policy.json
   ```

6. Set its secrets and variables; each `gh secret set` prompts for the value, `BLOB_READ_WRITE_TOKEN` taking the value of `DVA_READ_WRITE_TOKEN`, `BLOB_READ_WRITE_TOKEN_MIRROR` that of `DOCS_MIRROR_READ_WRITE_TOKEN`, `DOCS_VERSIONS_WRITE_TOKEN` the token from step 3, `VERCEL_TEAM_ID` the team id, and `DOCS_VERSIONS_GLOBAL_CONFIG_ID` the id `manifest create` printed in step 1:

   ```sh
   gh secret set BLOB_READ_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine
   gh secret set BLOB_READ_WRITE_TOKEN_MIRROR --env docs-publish-docs --repo coder/docs-engine
   gh secret set DOCS_VERSIONS_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine
   gh secret set VERCEL_TEAM_ID --env docs-publish-docs --repo coder/docs-engine
   gh secret set DOCS_VERSIONS_GLOBAL_CONFIG_ID --env docs-publish-docs --repo coder/docs-engine
   gh variable set DOCS_SMOKE_URL --env docs-publish-docs --repo coder/docs-engine --body https://coder-docs.coderite.app/docs
   ```

7. Admin: create the read environment `docs-read-docs` the same way, restricted to `main` with no required reviewers, and set its one secret, `DOCS_VERSIONS_GLOBAL_CONFIG`, the store's connection string, which holds a read-only token (Storage, the store, Tokens):

   ```sh
   gh api -X PUT repos/coder/docs-engine/environments/docs-read-docs -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true' > env.json
   gh api -X POST repos/coder/docs-engine/environments/docs-read-docs/deployment-branch-policies -f name=main -f type=branch > policy.json
   gh secret set DOCS_VERSIONS_GLOBAL_CONFIG --env docs-read-docs --repo coder/docs-engine
   ```

8. Once `coder-docs` was on Standard protection, publishing switched to `/docs`, which froze `/beta-docs`, and the new site was filled:

   ```sh
   gh variable set DOCS_PUBLISH_SITE --repo coder/docs-engine --body docs
   gh workflow run backfill-versions.yml -f site=docs -f lines=true
   gh workflow run backfill-versions.yml -f site=docs -f lines=false -f tags=true -f tag_chunk=0
   gh workflow run backfill-versions.yml -f site=docs -f lines=false -f tags=true -f tag_chunk=1
   ```

   With `beta` gone from the site table, deleting the variable no longer switches publishing back; an unset variable now means `docs`.
9. Smoke test the router host: `ROUTER_URL=https://coder-docs.coderite.app/docs node apps/router/scripts/smoke.mjs`.

When coder.com started serving `/docs` from `coder-docs` and redirecting `/beta-docs` to it, the smoke check and the weekly header check were pointed at the public site:

```sh
gh variable delete DOCS_SMOKE_URL --env docs-publish-docs --repo coder/docs-engine
gh variable set DOCS_SITE_URL --repo coder/docs-engine --body https://coder.com/docs
gh variable set DOCS_BASE_PATH --repo coder/docs-engine --body /docs
```

### Blob stores

Each site's archive needs two Vercel Blob stores in the team, created once from the dashboard (Storage → Create Database → Blob).
For the `docs` site they are:

- `docs-versions-archive-docs` — **private**.
  Holds every published version under `versions/<id>/<sha>/`.
- `docs-versions-mirror-docs` — **public**.
  Holds the unprotected `/versions.json` mirror for consumers outside the docs host.

Connect the archive store to the site's router project (`coder-docs`), so the router's `@vercel/blob` SDK can read it (see `apps/router/README.md`).
A Blob read-write token exists only as the environment variable of a project connection, so keep an empty holder project, `docs-publish-tokens` (`vercel project add docs-publish-tokens --scope codercom`), that never deploys: connect both stores to it with the token variable ticked, then read the values with `vercel env pull` from a directory linked to that project (they cannot be revealed in the dashboard) and store them in the site's environment below as `BLOB_READ_WRITE_TOKEN` (archive) and `BLOB_READ_WRITE_TOKEN_MIRROR` (mirror).
Vercel only lets a second connection *prefix* the variable name, so the holder project holds the `docs` site's tokens as `DVA_READ_WRITE_TOKEN` and `DOCS_MIRROR_READ_WRITE_TOKEN`; the GitHub secrets keep the names the workflow reads.
Disconnecting a store from the holder project revokes its token, so leave the `docs` site's connections in place.

### Retiring the beta site

The `beta` site (`/beta-docs`, router project `coder-docs-router`) is retired: coder.com answers `/beta-docs` paths with a 308 to the same path under `/docs`, the `/docs` manifest holds every line and tag the beta manifest did, and nothing in this repository refers to its Vercel or GitHub objects any more.
Delete them by hand, in this order; each step needs a Vercel admin or a repository admin, as marked:

1. Vercel admin: disconnect only the beta stores, `docs-versions-archive` and `docs-versions-mirror`, from `docs-publish-tokens`, which revokes their tokens; leave the `docs` site's `DVA` and `DOCS_MIRROR` connections alone.
2. Vercel admin: delete the Blob stores `docs-versions-archive` and `docs-versions-mirror`, after confirming that nothing outside the docs host still reads the beta mirror's `/versions.json`.
3. Vercel admin: delete the Global Config store `docs-versions`.
4. Vercel admin: delete the Vercel project `coder-docs-router`.
5. Vercel admin: revoke the Vercel access token that wrote the beta manifest, the `DOCS_VERSIONS_WRITE_TOKEN` of the `docs-publish` environment.
6. Repository admin: delete the GitHub environment `docs-publish`.

### GitHub environments

Each site has two environments: one for its write secrets, `docs-publish-docs` for `docs`, and one that can only read the manifest, `docs-read-docs` for `docs`.
`scripts/publish/sites.mjs` names both, as `environment` and `readEnvironment`.

Create both on this repository, restricted to `main` under their deployment branch policy.
Neither may be reviewer-gated: the daily reconciler runs in the read environment and dispatches publishes into the write environment, and coder/coder's trigger and the engine republishes run in them too, all unattended, so a required reviewer would stall them indefinitely.

The read environment holds one secret, `DOCS_VERSIONS_GLOBAL_CONFIG`: the site's Global Config connection string, with a read-only token.
The jobs that only read the manifest bind it: `reconcile-versions.yml`'s `reconcile`, `republish-lines.yml`'s `enumerate` and `historical-sync.yml`'s `floor`.
They cannot see the write environment's tokens at all, so a mistake in their YAML cannot hand them one.
`sites.test.mjs` checks that those jobs bind the read environment and reference no secret but `DOCS_VERSIONS_GLOBAL_CONFIG`.

The write environment's secrets are environment-scoped, since only the `publish` job (the one job bound to that environment) ever reads them.
This scoping is the whole security argument for the two-job split, and it is enforced rather than merely documented: `publish-version.yml`'s `build` job begins by failing the run if any of the three is readable there, so adding one as a repository secret — the obvious-looking fix for a "token must be set" failure — breaks loudly instead of quietly handing an archive write token to the job that compiles untrusted content.

| Secret                            | Value                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `BLOB_READ_WRITE_TOKEN`           | The site's archive store's read-write token (`docs-versions-archive-docs` for `docs`).                                   |
| `BLOB_READ_WRITE_TOKEN_MIRROR`    | The site's mirror store's read-write token (`docs-versions-mirror-docs` for `docs`).                                     |
| `DOCS_VERSIONS_WRITE_TOKEN`       | A Vercel token with write access to the site's Global Config store (`docs-versions-new` for `docs`).                     |
| `VERCEL_TEAM_ID`                  | The team id, for example `team_...`. Not a credential; a secret so run logs mask it.                                     |
| `DOCS_VERSIONS_GLOBAL_CONFIG_ID`  | The site's Global Config store id. Not a credential; a secret so run logs mask it.                                       |

Variables, environment-scoped, for the same reason:

| Variable                             | Value                                                          |
| ------------------------------------ | -------------------------------------------------------------- |
| `DOCS_UPLOAD_CONCURRENCY`            | Optional; how many archive puts run at once (default `16`).    |
| `DOCS_UPLOAD_REUSE`                  | Optional; `true` copies unchanged objects (see below).         |
| `DOCS_SMOKE_URL`                     | Optional; see "Publishing sites" above.                        |

`DOCS_UPLOAD_CONCURRENCY` is a tuning knob, not a precondition: `publish:upload` refuses anything but a whole number of at least 1 and logs the elapsed upload time and the concurrency it ran at, so the way to try `32` or `64` against the archive store's rate limits is to set the variable, dispatch one publish, read the "Upload to the archive" step's timing line, and keep or unset it.

### Version redirects

Each version carries its own redirects, from the `docs/redirects.json` of the exact `coder/coder` commit it is built from.
The format is the contract `coder/coder` owns: routes relative to the version's docs root, an optional trailing `/*` wildcard, `/` for the docs root, a non-wildcard route with an optional `#fragment`, an allowed `https://` URL, and `permanent` defaulting to `true`.
The legacy form (`/docs/...` routes and a trailing `:name*` parameter) is accepted during the migration and normalized to the same rules.
`scripts/version-redirects.mjs` reads and validates the file with `parseVersionRedirectsFile` from `@coder/docs-manifest`.
`sync-docs.mjs` runs it before the build so an invalid file fails the version early, and `archive-layout.mjs` runs it again and writes the normalized rules to `.archive/_redirects.json` at the archive prefix root, beside `_publish.json`.
The object is always written: a missing file or an empty array yields `{"version":1,"rules":[]}`, so the router can tell a version with no rules from one published before this existed.
`_redirects.json` is listed in `_publish.json` and uploaded like any other object, so it is read back and hashed by `publish:verify`.
One invalid rule fails the whole file, as it does for `apps/router/redirects.json`: the version's build fails, nothing is uploaded, and the previous publish keeps serving.
The error names the rule; the fix is a commit to `docs/redirects.json` on that branch.
The normalized `_redirects.json` must be at most 1 MiB (`MAX_VERSION_REDIRECTS_BYTES`), which the router will not read past; `sync-docs.mjs` and `archive-layout.mjs` check its serialized size, and the upload checks the file again and fails the publish before anything is put.
The router applies the rules on a miss inside that version (`apps/router/README.md`, "Redirects"); the check that a destination exists belongs to `coder/coder`'s CI and to the router's probe, not to the publisher.

A change to only `docs/redirects.json` changes the docs tree, so coder/coder's trigger republishes the version on that push, and the daily reconciler would see it as behind if that push were missed.

`DOCS_UPLOAD_REUSE` is also opt-in.
Every upload writes `_objects.json` beside `_publish.json`, recording the SHA-256 and size of each object as the publish job itself read it; the untrusted `build` job never writes it.
With the variable set to `true`, the publish job reads the manifest before uploading, finds the prefix this version is served from now, and copies each object whose bytes hash to what that prefix's `_objects.json` recorded with a server-side `copy()` instead of uploading it again.
The storage layout does not change: every prefix still holds a full copy of its version, so the router, cleanup, and rollback are untouched.
A missing record, a record over 16 MiB (which is not read), a failed manifest read, or a failed copy falls back to a plain upload, and the "Upload to the archive" step's log line reports how many objects were copied and how many megabytes were sent.

The base path, site URL and analytics flag are not variables at all: `publish-version.yml` takes them from the site table, so `build` and `publish` always agree on them.
`sites.test.mjs` checks that every site URL and router URL ends with its site's base path, and the build checks the site URL against the base path again before compiling.
A base path that disagrees with the router's own `ROUTER_BASE_PATH` is caught only by the post-publish smoke check, which then restores the manifest, so keep the table and the router in step.

Two settings must instead be **repository**-level, never environment-scoped, because the jobs that read them carry no `environment:` at all and could not read an environment-scoped value:

- `vars.DOCS_PUBLISH_SITE`, a repository variable, optional: the site every run without a `site` input publishes to (see "Publishing sites" above); unset means `docs`.
  It is read before any environment is bound, since it decides which environment that is.
- `vars.DOCS_SEMANTIC_SEARCH`, a repository variable, optional.
  Set to `1`, the `build` job builds the semantic search index and turns on the hybrid search dialog; unset, published versions keep keyword search only.
  It takes effect on each version's next publish.
  PR previews on the `coder-docs` project set it in `apps/docs/vercel.json` instead.

The repository variables `DOCS_SITE_URL` and `DOCS_BASE_PATH` are read only by the weekly production header check in `security.yml`, and name the site coder.com serves to readers.

### REST API endpoint routes

`coder/coder`'s redirect check (`scripts/docsredirectscheck`) also covers the REST API endpoint pages, whose routes come from `coderd/apidoc/swagger.json` rather than `docs/manifest.json`.
It derives those routes itself, so `make lint` can run it offline, and a CI job there compares its list with this engine's at the commit `docs/.engine-ref` pins.
`node scripts/api-routes.mjs <swagger.json>` prints the engine's list from `apiReferenceRoutes` in `@coder/docs-build`: one line per operation page, in document order, with the route, a tab, then the method and path.
It imports the package's built `dist/`, so build it first with `pnpm turbo run build --filter=@coder/docs-build...`, as the coder/coder job does.
A change to how `applyOpenApiReference` names a page needs the same change in that check, or its parity job fails once the pin moves.

### First publish

Once the environment above exists:

1. `gh workflow run publish-version.yml -f ref=main`, then check the router at `/docs/@main/` through its bypass secret.
2. `gh workflow run publish-version.yml -f ref=release/2.37` for the mainline (root) line, then once more for each other supported line (`release/2.36`, `release/2.35`, `release/2.34`, `release/2.29` as of this writing, or whatever the support matrix names at the time).
3. `gh workflow run backfill-versions.yml -f lines=true` for every line back to the 2.9 floor.
   This always dispatches `main` and every line at or above the floor, so it re-dispatches `main` and the lines just published above too, harmlessly, since publishing is idempotent per ref and commit.
   It is fine to skip this step if every line back to the floor was already published by hand.
4. `gh workflow run backfill-versions.yml -f tags=true -f tag_chunk=0`, then again with `-f tag_chunk=1`, for every tag: GitHub caps one matrix at 256 jobs and there are 371-plus tags, so the tags are split into two dispatches.

### Reconciler

`reconcile-versions.yml` is the backstop behind the coder/coder trigger (below): it runs twice a day, at 06:17 UTC, after the Americas' working day and before Europe's, and again at 12:17 UTC, before the Americas' day starts, and on demand, through `apps/docs/scripts/publish/reconcile.mjs`, against the site `DOCS_PUBLISH_SITE` names (`docs` when unset), and every publish it dispatches names that site.
Its first step checks that the site's environment holds `DOCS_VERSIONS_GLOBAL_CONFIG`, and fails the run if it doesn't.
It only reads the manifest, so it never holds the write token.
It also creates the `docs-archive-drift` tracking label when it does not exist yet.
`gh issue create --label` does not create a missing label; it fails the step instead.

Its floor is the oldest line in the manifest's support matrix (2.9 only when the matrix is empty), and it starts at most twelve publishes per run for missing or behind refs, `main` and the mainline first, then the other lines, then tags, newest first; the rest stays on the tracking issue for the next run, and everything below the floor is `backfill-versions.yml`'s job, in chunks, on demand.
Twelve covers a busy day: coder/coder's busiest day of the past year published seven final releases, on six lines, so even a day the trigger missed entirely leaves at most one or two refs for the next run, and a normal day, when the trigger works, leaves none.
The twelve are separate `publish-version.yml` runs with no shared `max_parallel`, so on a day the trigger missed they can all reach the archive Blob store at once, six times the republish limit (see "Republish and backfill"); a publish that loses an upload to the store's rate limit is still missing the next day, so the next run dispatches it again.
The first run against an empty archive once dispatched 230 builds at once, which is what the cap is for.
A missing `vX.Y.Z` tag publishes only once coder/coder has published it as a final GitHub release, the signal the trigger follows; until then the report lists it under `unreleased`, which does not open the tracking issue.
A final tag is pushed before the release workflow builds and publishes its release, and a tag published before its release is frozen without its release date and link, so the reconciler reads the list of published releases from the GitHub API each run, and fails the run if it cannot or if the list comes back empty, since an empty list would quietly hold every missing tag as unreleased.
Release candidate tags (`vX.Y.Z-rc.N`) never match the tag pattern, so they are never published at all.
It never republishes for an engine change: that is `republish-lines.yml`'s job (see "Republish and backfill"), and the report's `engineDrift` list is for information only.
Builds run on GitHub-hosted `ubuntu-latest` (16 GB); Depot's `depot-ubuntu-22.04-4` stays available as the `runner` input once the repository is enabled on Depot, whose runners have so far been assigned to this repository's jobs without ever connecting.
It dispatches a publish for a missing `release/X.Y` branch or `vX.Y.Z` tag at or above that floor, and for a line or `main` whose docs tree (excluding `docs/.style/`) actually differs from the manifest's recorded commit — not merely because the branch's tip commit moved, since `main` and release branches advance on plenty of non-docs commits.
It only ever reports, and never dispatches, a moved tag (a tag whose GitHub commit differs from the manifest — the supply-chain signal the design's threat model names), and an orphan manifest entry whose ref no longer exists; tags are never counted as drifted on engine grounds.
It also reports, on its own issue and never acting on it, a code-server pin whose docs tree is behind code-server's `main` (see "The code-server pin").
Non-root versions serve `images/` from the base path rather than their own asset prefix, so an image present only in an older version 404s there; per-version assets are an open decision in `ARCHITECTURE.md`.
It does not check whether an already-published prefix's files still match its upload index, so a damaged or partially deleted prefix goes unnoticed until a human catches it; that prefix-integrity pass is a follow-up, not something this reconciler does.
It defers its whole dispatch cycle while any `republish-lines.yml` or `backfill-versions.yml` run is queued or in progress, and skips any individual ref that already has a queued or running `Publish <ref> (<site>)` run for the same site, so a run never queues a duplicate build behind one already on its way.
It catches what the trigger misses: a push or release while the trigger was down or misconfigured, a new line or tag, and a ref that existed before the trigger.
Findings live in one open GitHub issue labelled `docs-archive-drift`, whichever site is active, opened when drift appears and closed when the archive matches GitHub again; its body names the site.

### Republish and backfill

`republish-lines.yml` rebuilds lines and `main` from the store under the current engine, so a docs-engine change (theme, components, engine packages) reaches them without waiting for each one's next docs commit.
Its `scope` picks which, from the manifest's support matrix, judged the same way `/versions.json` shows each line's support:

- `supported` is `main`, the development line (a line with no tags yet) and every line in the support matrix.
  A push to this repository's `main` that changes what the publish build reads (`packages/`, `apps/docs/`, the root workspace files, or `publish-version.yml`, but not READMEs, tests or fixtures) runs it, so an engine change reaches the supported versions as soon as it merges.
- `unsupported` is every other line.
  A weekly schedule, Sundays at 09:17 UTC after that day's reconciler run, runs it, so older lines catch up within a week.
- `all` is both, and is the default for a run started by hand.

The router and the offline export are not part of the publish build, so changes only to `apps/router/` or `apps/offlinedocs/` do not trigger it.
Runs queue per site and scope: one runs, and a newer one waits behind it, replacing any run already waiting, so a burst of engine merges ends in one more run, of the newest commit, rather than a pile of them.
A run started by a push or the schedule names the site `DOCS_PUBLISH_SITE` gives, like any run without a `site` input.
Tags are never republished automatically.
With `tags: true` it also rewrites the archive prefix of every frozen tag on the scope's lines in place — an emergency-only path for a defect in shared client code that must reach frozen tags — forcing a rebuild of byte-identical docs content under the new engine and leaving the tag's stale hashed assets behind (harmless, since nothing still links to them).

`backfill-versions.yml` does the first population of the archive: `main`, then every release line from a `floor` input (default `2.9`), then every release tag from that floor, newest first.
Tags are chunked into two matrix dispatches by minor-version parity (the `tag_chunk` input, `0` or `1`) rather than by list position, since GitHub caps one matrix at 256 jobs and there are more tags than that; chunking by parity means a tag cut between the two dispatches never shifts which chunk any tag belongs to.
Publishing is idempotent per ref and commit, so re-running either workflow only ever fills gaps.
Both take an optional `site` input that overrides `DOCS_PUBLISH_SITE` for that run, resolved once in their first job; `republish-lines.yml` enumerates from that site's manifest.

Both workflows fan out `publish-version.yml` runs, and the archive Blob store caps concurrent requests per store, not per job: with sixteen puts in flight per publish, a few publishes at once already exceed it, which is how a republish matrix and a run of forced tag publishes on the same afternoon lost four uploads to `BlobServiceRateLimited` ("Too many requests please lower the number of concurrent requests - try again in 60 seconds").
The `@vercel/blob` SDK retries other transient failures on its own but bails on a rate limit at once, so every Blob call in the publish path (`publish:upload`'s puts, `publish:verify`'s reads, `publish:mirror`'s write, `publish:cleanup`'s lists and deletes) goes through `scripts/publish/blob-retry.mjs`, which waits as long as the store's `Retry-After` asks, backs off exponentially with jitter when it does not say, logs each wait, and after five minutes gives up with the store's own error.
`publish:upload` also sheds load: the first 429 halves the number of workers still pulling files, and each later burst halves it again, down to two, for the rest of that run, so a batch of publishes converges on what the store will take instead of every job retrying at sixteen.
The `max_parallel` defaults (`2` for republish, `3` for backfill) keep a batch under the limit with that margin, and both inputs stay adjustable for an operator who has watched a run.
Any experiment with `DOCS_UPLOAD_CONCURRENCY` above `16` must be a single publish with nothing else publishing, never a batch: during a batch the store's answer measures the batch, not the new value, and the shedding would quietly undo the setting under test.

### Cleanup

`publish:cleanup` deletes an archive prefix once the manifest no longer references it and it has stayed unreferenced for at least seven days, giving an in-flight reader time to finish against a prefix the manifest just stopped pointing at.
A tag prefix (`versions/<id>/<sha>/` for a `vX.Y.Z` tag) is never deleted by the pipeline, whatever the manifest says, since a tag is frozen forever once published.

Every upload writes a small `_uploading.json` marker at the prefix root before any other object, and `_publish.json` last.
A re-upload of the same commit leaves the old `_publish.json` in place until its final put, so cleanup takes the newer of the two as the prefix's last activity and keeps any prefix whose last activity falls inside the grace period.
The listing ages each prefix by `_publish.json` alone to pick candidates; the check that decides is a re-read of both objects, made after the candidate's objects have been listed and immediately before each delete call, including a delete retried after a rate limit.
A prefix without `_publish.json` is never deleted: at listing time it is an upload in flight, and at delete time it is already gone.
A skipped candidate is logged with the reason, either `saw upload activity at <time>` or `its _publish.json is gone`.
The one window left is between that re-read and the store acting on the delete.

### coder/coder trigger

Publishing is event-driven.
Two workflows in coder/coder start this repository's `publish-version.yml`.
`.github/workflows/docs-publish.yaml` runs on a push to `main` or `release/X.Y` that changed `docs/` outside `docs/.style/`.
`.github/workflows/docs-publish-releases.yaml` runs when a GitHub release is published (`release: released`), for its `vX.Y.Z` tag.
Each sends only the ref's name, never a commit, and exits without dispatching for any other ref.
They send no `site`, so the publish goes to the site `DOCS_PUBLISH_SITE` names.

Versions follow published releases, not tags.
`released` fires when a release is published as final or promoted from a prerelease, never for a draft or a prerelease, so a release candidate (`vX.Y.Z-rc.N`) never publishes.
A final release's tag is pushed before its release workflow publishes the release, so a tag-triggered publish could freeze the version before its release date and link exist.

A burst of merges does not pile up builds.
`publish-version.yml` queues runs per site and ref instead of cancelling them: one runs to the end, the newest dispatch waits behind it, and each newer dispatch replaces the one waiting.
The waiting run resolves the branch to a commit when its build job starts (`build`'s "Resolve the ref to a commit" step), so it builds the head at that moment, which includes every merge it replaced.
A tag that is already published stops at the `check` job and the run ends green without building.

A `republish-lines.yml` matrix job shares that group with the ref's standalone runs.
While a coder/coder publish of `release/X.Y` runs, the matrix job for `release/X.Y` waits behind it, and a second coder/coder dispatch for the same ref replaces the waiting job, so the republish run ends red with that leg cancelled.
That is expected and needs no re-run: the newer dispatch builds the ref under the newer engine commit.

`reconcile-versions.yml` stays as the backstop (see "Reconciler"), so a missed event costs at most eighteen hours, the gap from the 12:17 run to the next morning's.
A run that finds a `republish-lines.yml` or `backfill-versions.yml` run in flight defers its whole dispatch, because that run's publish jobs are invisible to the reconciler's per-ref dedupe; the second daily run retries what the first deferred, so an engine merge near 06:17 costs six hours, not a day.

#### The publish App

The two workflows authenticate with a GitHub App of their own, `coder-docs-publish` (the name is settled when the App is created), whose only permission is Actions: Read and write on this repository.
Its secrets, `DOCS_PUBLISH_APP_ID` and `DOCS_PUBLISH_APP_PRIVATE_KEY`, live in a coder/coder environment, `docs-publish`, whose deployment rule admits only `main`, `release/*` and `v*` tags, never a repository secret.
Actions write on this repository is more than starting `publish-version.yml`: a token can start any workflow here with any of its inputs, and cancel or re-run runs, so the key must be readable only by coder/coder's own release refs.
A repository secret is readable by a workflow pushed to any branch of coder/coder, with no pull request and no review, which is how the reader App's key was read in November 2026; the environment's ref rule is what keeps a pushed branch from minting a publish token.
The reader App, `coder-docs-engine-reader`, stays Contents: Read-only for docs previews and gains no permission, so a leak of one App's key never carries the other's.
Each workflow downscopes its token to this repository and `actions: write`, and each token lasts an hour.

Setting it up needs an organization owner and a coder/coder admin:

1. An organization owner creates the App under the coder organization's Developer settings, then GitHub Apps, with Repository permissions Actions: Read and write and nothing else, no webhook, and installation limited to this organization.
2. The owner installs it with Only select repositories, `coder/docs-engine` alone, and generates a private key.
3. A coder/coder admin creates the `docs-publish` environment under coder/coder's Settings, then Environments, sets its deployment branches and tags to Selected, adds the rules `main`, `release/*` and the tag rule `v*`, and stores the App's ID as `DOCS_PUBLISH_APP_ID` and its key as `DOCS_PUBLISH_APP_PRIVATE_KEY` there, and nowhere at repository level.
   No required reviewer: the trigger runs unattended on every merge.
4. Merge the docs-engine change that queues publishes and the coder/coder pull request that adds the two workflows on the same day.
   Until the coder/coder workflows land, a new ref waits for the reconciler, or for a publish started by hand from this repository's Actions tab.
5. After the coder/coder pull request merges, confirm the next `docs/` merge to `main` shows a `docs-publish` run in coder/coder's Actions tab, with a deployment to the `docs-publish` environment, and a `Publish main (<site>)` run here.
   On the first final release after that, confirm `docs-publish-releases` ran too, since no branch push exercises the release path.

A workflow missing either secret fails at its first step with a message naming both, rather than skipping silently; on a ref the environment does not admit, the job never starts.
Rotate the key by generating a new one on the App, replacing `DOCS_PUBLISH_APP_PRIVATE_KEY` in the `docs-publish` environment, and deleting the old key on the App.

### Serving under a base path

Both build modes honor `DOCS_BASE_PATH`.
Next applies it to routes and `_next/` assets, the MDX component map applies it to root-relative image URLs, and the layout applies it to the favicon links, so a page built with `DOCS_BASE_PATH=/docs` asks the host only for paths under `/docs/`.
The static export is still written as if at the root; the publisher's layout step places the files under the base path, so the archive keys carry it and the router looks them up with the base path intact.

### Social cards

A page's Open Graph and Twitter tags name a preview image at `DOCS_OG_IMAGE_ENDPOINT`, coder.com's `/api/dynamic-og`, with the page's title, description, and section path in the query string.
The classic docs site already uses that generator, so the two sites share one card design and restyling them is one change on coder.com rather than a rebuild of every archived version here.
Generating the images at build time was the alternative and is the wrong shape for this export: it is static, so it has no image route to serve, and the endpoint is same-origin with the docs anyway.

`DOCS_SITE_URL` is the public origin plus base path, `https://coder.com/docs`, and it is the only thing that can tell a static export where its pages are actually served; `og:url` is omitted without it.
A Vercel preview builds the same export at its own deployment URL, so it names that instead (`scripts/site-url.mjs`), and `og:url` on a preview page points at the preview.
A build with no endpoint emits no card tags at all.

### Canonical links and indexing

Every version serves the same page at the same slug, so a crawler sees `/v2.36/admin/users/` and `/@main/admin/users/` as copies of `/admin/users/`.
Each page therefore carries `<link rel="canonical">` naming the mainline, unprefixed URL for its slug, `${DOCS_SITE_URL}/<slug>` (`${DOCS_SITE_URL}` itself for the home page), on every version including `main`, which is the rule the classic docs site follows.
Every version that is not the root also carries `<meta name="robots" content="noindex, follow">`, so only the mainline enters the index while the links on every copy are still crawled.
Unlike `og:url`, the canonical always names `DOCS_SITE_URL` itself, never a Vercel preview's own URL: a preview is a copy of the public site, and its canonical says so.
Without `DOCS_SITE_URL` a page carries neither tag (`packages/docs-next/src/seo.ts`).
That is what the offline export does: an air-gapped reader cannot reach coder.com, and a card pointing at an image they cannot load is worse than no card.

### Sitemap

The mainline build emits `<base path>/sitemap.xml` (`https://coder.com/docs/sitemap.xml`), served as `application/xml; charset=utf-8`.
It lists every mainline page at the same URL its canonical link names, `${DOCS_SITE_URL}/<slug>`, and nothing else.
The other versions are `noindex`, so they emit no sitemap: a non-root build writes an empty one at its export root, which `layoutPlan` drops, and the router reads `<base path>/sitemap.xml` from the mainline like any other unprefixed path.
A build with no `DOCS_SITE_URL` writes an empty but well-formed sitemap, since it cannot form absolute URLs.

Each entry's `<lastmod>` is the committer date, in ISO 8601 with its offset, of the newest commit that changed the page's source file or any file it includes, as of the commit being built.
The sync reads it from one `git log --first-parent --no-renames --name-only` pass over the docs tree (`readGitLastModified` in `@coder/docs-sources`) and writes `.generated/last-modified.json`, which the sitemap route reads.
History is followed along first parents, so a change dates from when it landed on the published line; a renamed file dates from the rename.
The CLI reference is committed in coder/coder like any other page, so its date moves only when its generated text does.
The REST API reference has no file under `docs/`: the build generates its pages from `coderd/apidoc/swagger.json`, so each one is dated from that document's history instead.
For each page the build hashes what the page renders from the converted document: an operation page's operation, its path's shared parameters, every component they reach and the security schemes it names; a tag page's description and cards; the schemas page's rows; and the landing page's cards, whose date is the newer of that and its own file's.
It then walks the commits that changed `swagger.json` on the published line, newest first along first parents, and dates each page from the newest commit after which its hash matches the current one, so a commit that touches a few endpoints re-dates only their pages.
The walk reads at most 1200 revisions (`DEFAULT_MAX_API_REVISIONS` in `@coder/docs-build`), fetches the missing ones in batches so a blob-less clone receives them as deltas of each other, and converts them on up to four worker threads.
A page unchanged back to the cap or a shallow boundary, or past a revision that does not convert, is undated, as is one changed since the newest commit.
The sync logs how many were dated as `API page dates, <n> of <m> dated`.
The Releases page's table is filled from the release schedule at build time, so its date reflects the page's own commits, not schedule changes.
A page is left undated, never given the build time, when any of its sources has no known date: an untracked file, a tree outside git, or a shallow clone, where every file last changed at or before the shallow boundary is undated.
The publisher therefore checks the content out with full history and no blobs (`fetch-depth: 0`, `filter: blob:none`); rename detection stays off because it would make git fetch blobs one at a time.
A local build from `DOCS_REPO` has full history through its clone; the fixture repo commits at fixed dates, so fixture builds date their pages the same way every time.
To check a publish, compare a page's `<lastmod>` with `git log -1 --format=%cI -- docs/<file>` in coder/coder at the published commit.

There is no fallback to the build time: a build date on every entry would tell crawlers that every page changed on every publish, and they learn to ignore the field.

The engine serves no `robots.txt`, because robots rules apply per host and coder.com owns its root.
The cutover adds `Sitemap: https://coder.com/docs/sitemap.xml` to coder.com's `public/robots.txt` and keeps `Sitemap: https://coder.com/docs-sitemap.xml`, which then lists only the code-server docs that coder.com still serves.
coder.com's own `sitemap.xml` also lists the docs pages, read from the classic renderer by `scripts/generate-sitemap.ts`, so the cutover drops them from it rather than keep a second list that goes stale.
robots.txt must not disallow `/beta-docs`, whose redirects to `/docs` crawlers need to follow, or the version paths (`/docs/vX.Y`, `/docs/@vX.Y.Z`, `/docs/@main`), whose `noindex` a crawler only sees if it may fetch the page.
Nor may it block what renders a page: `/docs/_next/`, the `.txt` payloads, `/docs/api/search`, the Markdown twins and images.

### The link back to the main site

The classic docs sit inside coder.com's header, so a reader there is never more than a click from the main site; these docs have no such header, and Fumadocs' header mark links to the docs home, as its convention has it.
`DOCS_HOME_URL`, `https://coder.com/`, adds a "coder.com" link to the sidebar footer, under the GitHub and theme controls on a desktop and at the bottom of the drawer on a phone, opening in the same tab.
The publisher's workflow is the only place that sets it: a preview and the offline export render no link, since neither has a public site to send a reader to.

### Analytics

`DOCS_ANALYTICS=1` (or `true`) loads coder.com's consent manager (Osano) and Google Tag Manager (`GTM-NLLNT3K`) on every page, and adds a "Cookie preferences" control to the sidebar footer that reopens Osano's drawer.
Unset, which is every preview, local build, and the offline export (a separate app that never renders these tags), the pages carry none of it.
The publisher's workflow sets it from the site table's `analytics` flag (on for `docs`; see "Publishing sites"), which controls what each build embeds in its pages.
The router reads its own `DOCS_ANALYTICS` at runtime for the archive's `Content-Security-Policy`, and coder.com's `next.config.js` restates that policy for `/docs`, replacing the router's header, so it needs the same origins.
The `coder-docs` Vercel project's own `DOCS_ANALYTICS` only reaches that project's PR previews, since it no longer serves the public site (see "Serving through coder.com").

An archived version keeps whatever `DOCS_ANALYTICS` was set to when it was built, because its archive is written once and never rewritten.
Turning the flag off does not remove the consent bootstrap, `OsanoScript`, or the "Cookie preferences" control from versions already published with it on.
The router's `Content-Security-Policy`, and coder.com's override of it, then block Osano's and GTM's scripts, and the control stays on the page but does nothing.
The reverse holds too: a version published while the flag was off never gets the consent banner once the flag goes on.
Either way, a version only picks up the current setting when it is republished.

The order matches coder.com's, with one deliberate difference:

1. An inline script in the head sets coder.com's Consent Mode defaults (everything but `functionality_storage` and `security_storage` denied, `wait_for_update: 500`, `ads_data_redaction`).
2. Osano's script is added once React has hydrated the page, which keeps its `Node.prototype` patches out of the first commit.
3. GTM is added only once Osano reports marketing consent, on arrival for a returning reader or when a reader accepts.
   Analytics consent alone never loads it, because the non-Google tags GTM injects ignore Consent Mode; Google Analytics for analytics-only readers needs those tags gated by Osano category inside the container first.
   coder.com loads GTM on every page before any choice and relies on Consent Mode to hold Google's own tags back; the docs load nothing from Google, and none of the vendors GTM injects, until a reader accepts.

Withdrawing consent has to undo step 3, and GTM and the tags it injected cannot be unloaded from a page the app keeps routing on the client.
So when a reader withdraws marketing after GTM has loaded, whether or not analytics stays accepted, the bootstrap pushes a Consent Mode update denying `ad_storage`, `ad_user_data`, and `ad_personalization` (and `analytics_storage` too if analytics is withdrawn as well), then reloads the page; on the reload Osano reports the choice and GTM is not added.
Withdrawing only analytics leaves GTM running, since marketing consent is still the reason to run it: the bootstrap denies `analytics_storage` and does not reload.
Nothing reloads on a reader's first choice, for a reader who arrives having denied, or on an accept.

The scripts, origins, and bootstrap live in `@coder/docs-config` (`analytics.ts`), shared with the router.
A reader who never chooses, or who denies, sends one request to `cmp.osano.com` for the script and, on a choice, one to `consent.api.osano.com` to record it.

With the flag on, `script-src` needs Osano, GTM, and every vendor GTM-NLLNT3K's tags inject, listed in `ANALYTICS_SCRIPT_ORIGINS`, and `blob:` (`ANALYTICS_SCRIPT_SCHEMES`): Osano starts workers from `blob:` URLs and ZoomInfo's tag writes a `blob:` script.
That list is a measurement of one container at one point in time, so it drifts as Marketing changes the tags in GTM-NLLNT3K; its docstring describes how to re-derive it.
Every entry is a bare origin except jsDelivr's, which is `https://cdn.jsdelivr.net/npm/hockeystack@latest/` rather than the whole CDN, since the bare origin would allow any npm package or GitHub file.
Measured on coder.com on 2026-09-29, HockeyStack's tag is the only one that loads from jsDelivr, fetching `hockeystack.min.js` and `hockeystack-6sense.min.js` from that directory without a redirect.
The tag asks for `@latest`, so the entry cannot pin a version; if Marketing changes that tag or adds another that loads from jsDelivr, the entry has to be re-measured.
The router's archive responses switch to that policy while its own `DOCS_ANALYTICS` is on.
`vercel.json` cannot vary by environment, so the `coder-docs` project, which now builds only PR previews of this export, always ships the policy for the flag off, and a test pins it to `DOCS_CONTENT_SECURITY_POLICY`.
Turning the tags on for those previews means shipping `docsContentSecurityPolicy({ analytics: true })` in `vercel.json` (or moving the project to a programmatic `vercel.ts`) once security has signed off on the origins.
This has no effect on the public site, which the router serves and gates separately, above.
coder.com's `next.config.js` restates the `/docs` policy (step 4 of "Serving through coder.com" below, and the [cutover runbook](https://app.notion.com/p/3f8d579be59281a691f1e6146c2fc1a9), internal, on Notion) and must carry the same origins.
Only `script-src` needs them: the policy has no `default-src`, so Osano's and the tags' requests, images, frames, and styles are not restricted.
Workers are the exception that `blob:` covers, since with no `worker-src` they fall back to `script-src`.

#### Events

The docs push two custom events to the Tag Manager `dataLayer` through `trackDocsEvent` in `@coder/docs-config/client`, so any tag Marketing adds to the container (Segment, GA4) can read them.
The helper pushes only once `window.google_tag_manager["GTM-NLLNT3K"]` exists, that is, after a reader accepted marketing consent and GTM loaded.
Before that it drops the event instead of queueing it, because GTM replays everything already in `dataLayer` when it loads, which would send an event from before consent.
With the flag off, on previews, in the offline export, for a reader who denied, or before GTM has loaded, nothing is pushed.
A reader who withdraws marketing consent gets a page reload, so no event can follow the withdrawal.

| Event                  | Fires                                                                                                   | Fields                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs_search`          | Once per search session, when the search dialog closes after the reader typed a query of 2 or more characters. | `search_term` (emails and runs of 32 or more token-like characters replaced with `[redacted]`, except snake_case names such as `CODER_ACCESS_URL` and `coder_agent`, whitespace collapsed, trimmed, at most 100 characters), `results_count` (0 if the results had not arrived), `product` (`coder` or `code-server`), `result_opened` (true when a result was chosen). |
| `docs_product_switch`  | When a reader picks a different product in the sidebar switcher.                                        | `from_product`, `to_product` (`coder` or `code-server`).                                                                                                    |

Search queries can hold pasted text such as error messages, so `search_term` is redacted and capped, and Security and Privacy should still review it before Marketing sends it on to Segment.
The event carries no result URL.
Page views are not sent by the docs: the container needs a history-change trigger, since the docs navigate on the client.
Marketing needs a Custom Event trigger for each event name above in `GTM-NLLNT3K`, and a tag per destination that reads the fields as Data Layer Variables; until then the events are inert.

The offline export never loads any of this: `turbo.json` does not pass `DOCS_ANALYTICS` to its build, its source names none of the analytics exports, and `pnpm --filter @coder/offlinedocs analytics:check`, run in CI after the build, fails if any page in `out/` carries Osano, GTM, the bootstrap, or the footer control.

Turning the tags on for the public site takes four switches, in this order, because a page that loads the tags under a policy without their origins gets its scripts blocked:

1. coder.com's `next.config.js` page policy for the docs path gains `ANALYTICS_SCRIPT_ORIGINS` and `ANALYTICS_SCRIPT_SCHEMES` in `script-src`.
2. The site's router project (`coder-docs` for `docs`) has `DOCS_ANALYTICS` set to `1` for Production, and the router is redeployed.
3. The site's `analytics` flag in the site table (`apps/docs/scripts/publish/sites.mjs`) is `true`, as it already is for `docs`; the publisher builds with it, and the weekly production header check reads the active site's flag to know which policy to expect.
4. Every line, `main`, and every tag is republished, since a version only embeds the tags when it is built.

### The beta banner

Every release-line and tag page can show a banner linking to the same page on the current documentation, and the current documentation can show one linking back.
Both are switched by one manifest item, `banner`, read at runtime from `/versions.json`, so frozen tags never need a rebuild to gain or lose it.
`main` and development lines never show it, because the current site has no counterpart for them.

Turn it on:

```sh
cat > banner.json <<'EOF'
{ "banner": { "enabled": true, "legacyBase": "https://coder.com/docs", "betaBase": "https://coder.com/beta-docs", "message": "Switch back to the classic docs site:" } }
EOF
pnpm --filter @coder/docs-manifest manifest write --file banner.json
```

Turn it off with the same file and `"enabled": false`.
A reader loading a page after that sees the change; the document is fetched once per full page load and cached for the life of the tab, so an already-open tab keeps the banner it started with until it is reloaded.
The banner links to `<legacyBase>/<slug>` for the mainline and `<legacyBase>/vX.Y/<slug>` for any other line; a tag links to its line, since the current site has no tag pages.
The link names where it goes rather than what it does: on a 2.36 page titled "Managing users" it reads "Coder 2.36 docs - Managing users", and "Coder 2.36 docs" when the page has no title.
A tag keeps its own id in that text ("Coder 2.36.1 docs") even though the link goes to its line.
The `message` is the lead sentence in front of it, defaulting to "Switch back to the classic docs site:"; it is hidden on viewports narrower than `sm`, where the link text alone has to carry the meaning visually.
The link's accessible name carries the lead as well, so a reader on a phone or in a screen reader's list of links is still told that following it leaves for the classic site.
Dismissal is remembered per browser and keyed on the message the reader saw, the manifest's or the default, so changed wording shows once more.
The banner floats over the content at the bottom of the viewport and takes no layout space, so its late arrival moves nothing and adds no height to short pages.
A page opened by its raw deployment URL has no `/versions.json` and shows no banner.

### Edge caching

Every request for a page or a navigation payload reaches the archive through coder.com's rewrite and the router, and a response that no edge may keep costs every hop each time.
The router therefore marks HTML, payloads, and everything else that is not a fingerprinted asset `public, max-age=0, s-maxage=60, stale-while-revalidate=300`: browsers revalidate on every use, while Vercel's edges, including coder.com's in front of the rewrite, keep a copy for a minute and serve it while fetching a fresh one.
`_next/static/` files carry content hashes in their names and are immutable for a year.
A publish is visible everywhere within a minute; inside that window a navigation payload from the old build makes the client fall back to a page load, which is the behaviour without caching.
The router serves archive objects from a route handler rather than middleware so that its own edge keeps the copy: Vercel's CDN never caches a middleware response.
`vercel.json` carries the same two rules for a Vercel deployment of the export.
The archive objects themselves are uploaded with a one-year store TTL, pages and payloads included, because every key lives under `versions/<id>/<sha>/` and a publish never changes the bytes behind one; the router reads through the store's CDN and sets the client-facing `Cache-Control` above itself, so the TTL only decides whether a miss at the router's edge is answered by the store's CDN or by origin storage.
Only `_publish.json`, `_objects.json` and `_uploading.json` keep a 60-second TTL: the first two are rewritten with new content when the previous mainline is republished under its version segment, and the marker is rewritten by every upload.
The publish pipeline reads all three, and the router reads `_objects.json` too, to refuse a key the version does not have without asking the store (see the router's README).
The emergency tag republish (`republish-lines.yml` with `tags: true`) rewrites archive keys in place; Vercel propagates an overwrite through the store's cache within 60 seconds whatever the object's TTL, the same minute the edge rule already tolerates.

### Client-side navigation on a static host

Both apps unset `NEXT_DEPLOYMENT_ID` in `next.config.mjs` before Next reads its config.
Vercel's build image sets it, and with it present Next 16 leaves the build id out of every navigation payload and expects a Next server to send the deployment id in a response header, which the static deployment and the archive never do; the client then rejects every payload and reloads the page on each click.
The router unsets it too, in `next.config.ts`, for the opposite reason: it is a Next server, so with the variable present it stamps its own deployment id on every payload it serves, the client finds that id instead of the build id it expects, and the page reloads.
That reload also drops a URL's `#fragment`, so a search result for a heading opened the page at its top.
The stitch e2e builds with the variable set and asserts every payload names its build id.
Navigation is client-side within one version's build; the version switcher is a document load, because each version is its own build.
The switcher's list also comes from outside the build: a per-version build knows only its own version, so `RuntimeVersionSwitcher` renders that one entry and then replaces the list with the router's `/versions.json` (the same fetch the banner uses) once it answers.
A page opened by its raw deployment URL, or a preview with no router, keeps the build-time list.

### Serving through coder.com

coder.com serves the docs at `/docs` by rewriting to the router, which serves every version from the archive, and answers the retired `/beta-docs` paths with a 308 to the same path under `/docs`.
This is how that path is wired, and what to recheck if it is ever rebuilt.

1. Set `ROUTER_BASE_PATH=/docs` on the `coder-docs` project and redeploy; confirm `<router host>/docs/versions.json` and a versioned page answer through the router.
   The publisher builds every `docs` version with the base path `/docs` from its site table, so its pages reference `/docs/...` assets.
2. Switch the router project's Vercel Authentication from "All deployments" to "Standard protection", so its production custom domain is public while every preview and `.vercel.app` URL stays behind login.
3. Add the rewrite to coder.com's `next.config.js`, following Vercel's guidance for rewrites: a literal destination host and an allowlisted path pattern.

   ```js
   rewrites() {
     return [
       { source: "/docs", destination: "https://<router host>/docs" },
       {
         source: "/docs/:path([A-Za-z0-9@._/-]*)",
         destination: "https://<router host>/docs/:path",
       },
     ];
   }
   ```

   Confirm on a coder.com preview deployment that it never adds a trailing slash to a `/docs` path (coder.com's own trailing-slash redirect sends a `/docs` path's slash form to its bare path, and the router serves both forms and never redirects between them, so a redirect that adds the slash back would loop) and that the pattern matches a nested page, a `/@2.36/` path, a `_next/static/` asset, and `/docs/versions.json`.
4. Add the header rules beside that rewrite, in the same `next.config.js`.
   Vercel applies the consuming project's header rules to the proxied response and replaces every upstream header of the same name, so coder.com's own catch-all rule drops the router's `Content-Security-Policy` unless the policy is restated for this path.
   Restate it for `/docs` and `/docs/:path*`, keeping coder.com's own `frame-ancestors` list, and restate the sandbox policy for `/docs/:path(.*\.svg)`.
   The policy itself is recorded in `ARCHITECTURE.md` under "Content Security Policy for the public docs host"; that section, `apps/docs/vercel.json`, the router's `SECURITY` map in `apps/router/lib/archive.ts`, and these rules all have to change together.
   Verify with `curl -sI https://coder.com/docs/` that the policy on the proxied response is the one in `ARCHITECTURE.md`, not coder.com's catch-all.
5. Watch the router's logs for the first hour after any change to the rewrite.

The stitched `coder-docs` deployment that first served this path is retired; every manifest item names an archive prefix.
The docs site is never built by Vercel's Git integration: production is published by the workflows into the archive, and pull requests are previewed by `docs-pr-preview.yml` in Actions.
`git.deploymentEnabled` in `apps/docs/vercel.json` turns Git deploys off for every branch, `main` included, so none of our branches builds with a Vercel project's environment variables if a project's root directory points here; `scripts/vercel-config.test.mjs` pins it, and `apps/offlinedocs/vercel.json` does the same for the offline export.
A pushed branch can change its own copy of this file, so the project-side Git settings are what stop a hostile push: a project that only takes prebuilt deploys should have its Git repository disconnected.

## Accessibility pass

`scripts/a11y-axe.mjs` serves a built `out/` on a local port and runs axe-core with the WCAG 2.0 to 2.2 A and AA tags over the fixture pages, once with the browser in light mode and once in dark.
The pages are `/`, `/admin/users`, `/admin/reference`, `/@0.1/admin`, and the `/authoring` section, whose pages carry tabs (with labels of several words), fenced code in several languages with comments, wide tables (two of them under one heading), a table with an empty header cell and a ✅/❌ support matrix, every callout type with inline code in it (some highlighted), feature-state pills, a GFM task list, and an image with alt text.
Two of them, `/` and `/authoring/tables`, are also scanned at a 390px mobile viewport with touch, in both modes, as `mobile-light` and `mobile-dark`.
Every desktop page is also scanned with the Contrast setting on More, as `more-light` and `more-dark`, with axe's `color-contrast-enhanced` rule on, so More is held to WCAG AAA contrast (7:1 for text).
The open search dialog is scanned in every mode, and the open display settings popover in the four desktop modes, as `/#search` and `/#settings`.

It fails on any WCAG violation not listed in `.github/a11y-allowlist.json`.
Each entry is `<owner> axe <mode> <page> <rule>`, where the owner is `pr-<number>` for the open pull request that fixes it, or `tracked-<topic>` for a known failure whose fix has no pull request yet.
It prints an entry that no longer matches as stale, so it can be removed.
axe's best-practice rules are reported on their own `best-practice` lines and never fail the run, except `landmark-unique`, which fails like a WCAG rule because every wide table's scroll region is a named landmark.

CI runs the pass on every pull request in the `axe accessibility pass` job, so new UI must pass it, or its failure must be allowlisted under an owner as above.
To run it locally, install Chromium once per machine, build the fixture, then run the pass:

```sh
pnpm --filter @coder/docs-site exec playwright install chromium
pnpm turbo run build --filter=@coder/docs-site
pnpm --filter @coder/docs-site a11y:axe
```

`--pages </a,/b>` picks other pages, `--mobile-pages </a,/b>` other mobile pages (an empty value skips the mobile scans), `--out <dir>` another export, `--chromium <path>` (or `A11Y_CHROMIUM`) a specific browser, and `--axe <path to axe.min.js>` (or `AXE_CORE_PATH`) an axe build outside `node_modules`.
`A11Y_PLAYWRIGHT` names a Playwright module to import instead of the workspace's own.

### Keyboard and focus checks

`scripts/a11y-keyboard.mjs` checks what axe cannot: how focus moves.
It serves the same `out/` and drives `/admin/users` in Chromium and Firefox, at 1280px and at 390px with touch, in light and dark mode.
In each run it checks that:

- the article has no `tabindex` on load;
- the first Tab stop is the "Skip to content" link, and it is visible once focused;
- Enter on the link moves focus to `#nd-page`, and the next Tab lands inside the article;
- the article's temporary `tabindex` is gone again after that Tab.

At 390px it also opens the mobile drawer and checks that the version switcher's outline has 3:1 contrast against the drawer behind it.

CI runs it after the axe pass in the same job.
To run it locally, install both browsers once, build the fixture as above, then run the checks:

```sh
pnpm --filter @coder/docs-site exec playwright install chromium firefox
pnpm --filter @coder/docs-site a11y:keyboard
```

`--page <path>` checks another page, `--browsers <chromium,firefox>` limits the browsers, and `--out <dir>` picks another export.

### Live sweep

The fixture pass only sees the fixture corpus, so failures that come from real content never reach it.
`scripts/a11y-live.mjs` reads a deployed site's `sitemap.xml`, visits every page in Chromium, and runs axe-core with the same WCAG 2.0 to 2.2 A and AA tags and `best-practice` tag as the fixture pass.
It writes `axe-live.json` and `axe-live.md` to `--out` (`a11y-live/` by default, which Git ignores).
The Markdown groups the failures by rule, ranked by the number of pages each affects, with example URLs and selectors, and files WCAG rules and the best-practice rules the fixture pass enforces (`landmark-unique`) apart from the rest.
Findings never fail it, and no CI job runs it; it exits non-zero only when it can't read the sitemap or can't scan a single page.

```sh
pnpm --filter @coder/docs-site a11y:live --out /tmp/axe-live
pnpm --filter @coder/docs-site a11y:live --base https://coder.com/docs/@main --sitemap https://coder.com/docs/sitemap.xml --out /tmp/axe-live-main
```

`--base <url>` (or `A11Y_LIVE_BASE`) picks the site, `https://coder.com/docs` by default.
`--sitemap <url>` reads another site's sitemap and maps its URLs onto the base, since only the default version publishes one.
`--concurrency <n>` (4) and `--delay <ms>` (250) keep the load polite, `--limit <n>` scans only the first pages, `--modes light,dark` adds dark mode, and `--chromium` and `--axe` work as for the fixture pass.
`--contrast standard,more` adds a run with `prefers-contrast: more`, which the site follows while the reader's Contrast setting is System, and `--aaa` adds the `wcag2aaa` tag, so More contrast can be checked at AAA.

A preview needs a Vercel login, so the sweep reads the project's Protection Bypass for Automation secret from `VERCEL_AUTOMATION_BYPASS_SECRET` and sends it only on requests to the scanned site's own origin.
Redirects aren't followed with the header attached: the browser follows them without it, and the sitemap fetch decides again for each hop, so a redirect to another site never carries the secret.
The browser also asks Vercel for its bypass cookie, which a same-site redirect then carries; the sitemap fetch doesn't, because Node's `fetch` keeps no cookies.
Keep the secret out of files and shell history, for example in the macOS Keychain:

```sh
VERCEL_AUTOMATION_BYPASS_SECRET="$(security find-generic-password -s vercel-coder-docs-bypass -w)" \
  pnpm --filter @coder/docs-site a11y:live --base https://<preview host> --sitemap https://coder.com/docs/sitemap.xml --modes light,dark --contrast standard,more --aaa --out /tmp/axe-preview
```

## URL and anchor parity

`scripts/url-parity.mjs` checks that every URL a reader or search engine can reach on the classic coder.com/docs resolves on this site to the same page, and every heading anchor on it to the same fragment.
It is the safety net for moving `/docs` to this engine: run it, and get every delta approved or fixed, before the cutover.

It builds the expected set from three sources:

- Every page in coder/coder's `docs/manifest.json` at each line's ref, at the classic URL (`/docs/<route>` for the mainline, `/docs/v2.36/<route>` for another line), including the `/docs/about` alias the classic site gives the home page.
- Every element id the classic renderer gives those pages, computed by running its remark and rehype stack (with `rehype-slug`) over the page's Markdown; the page's h1 is left out, since a missing fragment lands at the top of the page anyway.
- The destination of every `/docs` rule in coder.com's `redirects.json`, followed through the whole chain, with pattern rules sampled once per version tag they accept and once with a real page slug.

It then asks the new site for each one and reports mismatches grouped by kind:

| Kind                       | Meaning                                                                                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing-page`             | The page is not served at the equivalent path.                                                                                                                          |
| `path-changed`             | The page is served, but under the engine's slug for the file rather than the classic route.                                                                             |
| `anchor-changed`           | A classic anchor is gone and a near-identical id exists (`reason` says whether a step prefix or punctuation changed).                                                   |
| `anchor-missing`           | A classic anchor is gone (`reason=tab-label` when the heading became a tab label).                                                                                      |
| `version-url-form`         | A version prefix this site shares with the classic one (`v2.36`, `@v2.36.6`) does not resolve; live mode only.                                                          |
| `version-url-form-classic` | A classic-only version prefix (`@v2.36`, `@release%2F2.36`, `@release/2.36`), which the router redirects to `v2.36`, does not resolve; live mode only.                  |
| `redirect-target-missing`  | A redirect chain ends at a page the new site does not serve.                                                                                                            |
| `redirect-anchor-missing`  | A redirect chain ends at a fragment the target page lacks (`classic=missing too` when the classic page lacks it as well).                                               |
| `redirect-target-outside`  | A redirect chain ends at docs this engine does not serve (code-server, v1).                                                                                             |
| `redirect-loop`            | A redirect chain never settles.                                                                                                                                         |
| `redirect-unchecked`       | A pattern rule the checker cannot sample; listed for a reviewer and never fails the run.                                                                                |

A raw-HTML anchor (`<a id="x">`) that the sanitizer renders as `user-content-x` counts as resolving, for a page's own anchors and for a redirect's fragment alike, because the engine's client sends `#x` to it.

Build mode checks an export, with the lines from `lib/versions.ts` and the corpus from `DOCS_REPO` (or the fixture repo the sync generates).
CI runs it against the stitched fixture with `fixtures/redirects.json`, and `fixtures/url-parity-approved.json` approves the fixture's known deltas.

```sh
pnpm --filter @coder/docs-site parity:urls
```

Live mode checks a deployed site: the lines are the mainline and every supported line in its `versions.json`, each line's ref is read from a local coder/coder clone, and `redirects.json` is fetched from coder/coder.com with `gh api`.
It makes roughly one request per page per line (about 2,200 today), so it is a manual run, not a CI job.

```sh
git -C ../coder fetch origin 'refs/heads/release/*:refs/remotes/origin/release/*'
pnpm --filter @coder/docs-site parity:urls:live -- --repo ../coder --json parity.json
```

Other flags: `--redirects <file>` for a local `redirects.json`, `--approved <file>` for reviewed deltas that should not fail the run (a JSON array of `{ "kind", "url", "anchor", "reason" }`, matched on kind, URL, and anchor; an approval that matches nothing is reported as stale), `--show <n>` for examples per kind, and `--concurrency <n>`.
The run exits non-zero on any mismatch that is not approved.

## Performance probe

`scripts/perf-probe.mjs` is a repeatable Playwright probe for a fixed page set against a base URL.
Run it before and after any change to caching, routing, prefetch, or bundle size, and paste its table into the pull request.
It measures a cold load (TTFB, DOMContentLoaded, load, LCP, request count, bytes by type, the document's `x-vercel-cache`), Next.js prefetch health (`Next-Router-Prefetch`/`Next-Router-Segment-Prefetch` responses by status), a sidebar-link navigation (time to URL and title, full-reload detection, request count by status), and a repeat load's cache state.
It runs five times by default and reports the median of each metric in one aligned table.

Playwright is optional: it is not a declared dependency, so install it once per machine before running the probe.

```sh
pnpm add -D playwright && pnpm exec playwright install chromium
pnpm --filter @coder/docs-site perf:probe -- --base https://coder.com --pages /beta-docs/admin/users,/beta-docs/install/kubernetes
```

Add `--compare <url> --compare-pages </docs/admin/users,/docs/install/kubernetes>` to run the classic site side by side and get a comparison table.
The sidebar link selector defaults to `#nd-sidebar a[href^="<base path>/"]` for the beta site and `aside a[href^="/docs/"]` for the classic site; override either with `--sidebar-selector` / `--compare-sidebar-selector` if a page's sidebar markup differs.
Other flags: `--runs <n>` (default 5), `--json <path>` to also write the raw per-run data, and `--chromium <path>` (or the `PERF_PROBE_CHROMIUM` env var) to pin a specific Chromium binary.

Reading the table: `ttfb`/`dcl`/`load`/`lcp` are load timings, lower is better; `reqs` and `bytes` are the cold load's request count and total transferred bytes; `cache` is the document response's `x-vercel-cache` (`HIT` is the goal on a repeat load); `nav ms` and `nav reqs` are the sidebar click's time and request count; `reload` is `true` when the click fell back to a full page load instead of a client-side navigation, which is a regression to chase down.
A prefetch line under each page's row reports prefetch responses by status; `404`/`308` entries there flag a broken router prefetch that a plain load can hide.
