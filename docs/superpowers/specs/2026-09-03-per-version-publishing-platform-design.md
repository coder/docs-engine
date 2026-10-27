# Per-version publishing: release lines, frozen tags, a runtime version manifest, and PR previews

Design agreed with Nick on 2026-09-02 and 2026-09-03, building on the per-version compile passes that shipped in `apps/docs` (one `next build` per version, stitched).
This document is the design record for four sub-projects that turn the docs site from one stitched deployment into a set of independently published versions behind a router.

## Vision

- Every release line `release/X.Y` from 2.9 onward is a docs section at `/@X.Y/` that tracks the branch tip.
  A merge to `release/X.Y` in coder/coder rebuilds and republishes that section only, within minutes.
- Every release tag `vX.Y.Z` is a frozen section at `/@X.Y.Z/`, published once when the tag is pushed and never rebuilt.
- `main` is the development section at `/@main/` and republishes on every docs change.
- The mainline release line also serves the site root, so canonical URLs (`/admin/`) stay stable across releases as they do today.
- Readers choose a version from a nested, searchable picker whose contents update the moment a version is published, without rebuilding any existing section.
- Docs authors get a preview of their coder/coder pull request's docs on every commit, behind an approval that only someone with write access can give.

## Why one stitched deployment cannot deliver this

A static deployment is uploaded whole, so "republish one section" is impossible inside it, and the corpus does not fit one deployment: 49 lines at ~370 MB each is 18–24 GB and 371 tags is ~137 GB more (measured: a version's export is ~370 MB and ~2,700 files, dominated by per-page RSC payloads).
Each version is already buildable alone in about two minutes and under 6 GB; what changes is that the version becomes the unit of publishing and of routing.

## The corpus (coder/coder, 2026-09-02)

| Set                                  | Count | Notes                                                        |
| ------------------------------------ | ----- | ------------------------------------------------------------ |
| `release/X.Y` branches               | 49    | 2.9 through 2.37; lines before 2.9 exist only as tags        |
| Release tags `vX.Y.Z`                | 371   | 377 minus 6 pre-releases (`rc`, `beta`, `alpha`, `pre`)       |
| Patch tags per recent line           | 8–15  | 2.31 has 15, 2.35 has 8                                      |
| Docs commits on `release/2.35` after `v2.35.0` | 3 | backports do move a line's docs after tagging           |

The floor is 2.9: lines and tags older than that are out of scope.
A branch matching `release/X.Y` is a line; other refs under `release/` (for example cherry-pick branches) are not.

## Architecture

```
coder/coder ──push release/*, main, v*──▶ docs-engine publish workflow
                                              │ build one version (~2 min, <6 GB)
                                              │ upload to Vercel Blob ──▶ archive store (one immutable prefix per publish: versions/<id>/<sha>/)
                                              └ write Global Config item ──▶ ┐
                                                                            ▼
reader ──▶ router project (coder-docs-router) ── proxy: /@<id>/* ──▶ that version's prefix in the archive store
                    │                             /        ──▶ the mainline version's prefix (root pages)
                    └ /versions.json (edge function assembling the manifest from Global Config)
                                                                            ▲
page's picker ── fetch /versions.json ── render Supported / Development / Unsupported ┘
```

Five components, described in the order they depend on each other.

### 1. Version manifest and Global Config (sub-project S1)

The manifest is the single source of truth for both routing and the picker.
It is stored in a Vercel Global Config as one item per version, so publishers never read-modify-write a shared document and two publishes can never race:

| Key            | Value                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| `line_<X-Y>`   | `{ id, label, ref, sha, deployment, publishedAt }`                                                              |
| `tag_<X-Y-Z>`  | `{ id, line, ref, sha, deployment, publishedAt }`                                                               |
| `dev_main`     | `{ id: "main", ref: "main", sha, deployment, publishedAt }`                                                     |
| `mainline`     | `"<X.Y>"` — the line served at the root                                                                         |
| `support`      | the support matrix: `{ "<X.Y>": "mainline" \| "stable" \| "security" \| "esr" }`                                |

The `/versions.json` line entry's `channel`, `support`, and `root` fields are not stored; the router derives them from the `support` and `mainline` items.

Store keys allow only letters, digits, `_`, and `-`, so dots in ids become hyphens; the item's `id` field is authoritative.

An edge function in the router serves `/versions.json`, assembled from those items, with `Cache-Control: public, max-age=60` and an ETag.
The schema is versioned (`schemaVersion: 1`) and additive-only: a tag built this year fetches this file for years, so fields are never removed or renamed, only added.
`generatedAt` is the time the router last fetched the manifest, so the ETag changes only when the manifest does.

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-09-03T00:00:00Z",
  "mainline": "2.37",
  "lines": [
    { "id": "2.37", "label": "v2.37", "ref": "release/2.37", "channel": "mainline", "support": "supported", "hotfixes": 0, "tags": ["2.37.0"], "root": true },
    { "id": "2.36", "label": "v2.36", "ref": "release/2.36", "channel": "stable", "support": "supported", "hotfixes": 4, "tags": ["2.36.4", "2.36.3", "2.36.2", "2.36.1", "2.36.0"], "root": false },
    { "id": "2.38", "label": "v2.38", "ref": "release/2.38", "support": "development", "hotfixes": null, "tags": [], "root": false },
    { "id": "2.33", "label": "v2.33", "ref": "release/2.33", "support": "unsupported", "hotfixes": 12, "tags": ["2.33.12", "…"], "root": false }
  ],
  "development": { "id": "main", "label": "main", "ref": "main" },
  "tags": [
    { "id": "2.36.4", "line": "2.36", "ref": "v2.36.4", "releasedAt": "2026-08-28T17:02:11Z", "releaseUrl": "https://github.com/coder/coder/releases/tag/v2.36.4", "publishedAt": "2026-09-04T10:15:00Z" }
  ]
}
```

The `tags` list carries every published tag once with its release metadata; a line's `tags` array is the ordered list of those ids, so consumers never have to join two documents.

Derived fields, computed by the edge function so publishers stay simple:

- `support` is `supported` when the line is in the support matrix, `development` when the line has no release tag yet (the usual one-day window after a branch is cut), otherwise `unsupported`.
- `hotfixes` is the highest patch number among the line's tags; the picker renders `(GA)` when it is 0, `(HF n)` otherwise, and `(DEVELOPMENT)` when there are no tags.
- `tags` is newest-first.
- Deployment URLs are not exposed in `/versions.json`; the router resolves them internally.

The support matrix lives in docs-engine's version config for now (the same place the six-version list lives today), and the publisher writes the `support` item from it on every run; the content-repo `versions.json` direction remains the eventual home and the publisher reads either.

#### Storage, limits, and read cost

Global Config (formerly Edge Config) stores are capped at 1 MB on every plan; the compact items — ref, SHA, deployment id, and publish time, about 100 bytes each — total about 40 KB today (49 lines and 371 tags) and grow roughly 1 KB per month at 10–15 tags a month, so size is not a constraint.
Reads are billed per SDK or REST call regardless of how many items the call returns (`getAll()` is one read), at $3 per million on the Pro plan with 100,000 a month included; writes are billed per REST call regardless of how many items the call changes, at $1 per 100 with 100 a month included, and propagate globally within 10 seconds.
The Pro included allotments are per team, shared with any other Global Config use on the same team.
The router's middleware reads the whole map with one `getAll()` per refresh and serves requests from an in-isolate copy refreshed on a 60-second interval, so reads scale with the number of edge isolates and the interval rather than with page views: an isolate that serves a minute of traffic costs one read however many pages it served.
The router matches every path except its own `/versions.json` and favicon: asset requests must reach the same deployment as the page that references them, so non-mainline version builds set `assetPrefix` to `/@<id>` and unprefixed asset requests go to the mainline deployment.
In the worst case of no caching, the monthly read cost is page views ÷ 1,000,000 × $3 — $1.50 at 500,000 docs page views, $6 at 2,000,000, $30 at 10,000,000 — and with in-isolate caching it is bounded by isolate refreshes instead, a few dollars a month at any traffic level.
A publish makes exactly one write: a single `PATCH …/items` request whose `items` array upserts every item that publish touches (the version item, and `mainline` or `support` when they change), applied atomically and leaving every other item untouched.
At one to three publishes a day that is 30–90 writes a month, inside the included 100; a month of 300 publishes would cost $2.
Vercel's Usage dashboard charts Global Config reads and writes per project, so the first week after the router ships yields the real read rate; the plan records it against this model, and the alternative — enabling Web Analytics on the docs project to count page views — has its own metered cost and is not required for this decision.
Publishers write through the Vercel REST API with one request per publish, using a token dedicated to that purpose.

For each tag the publisher also records `releasedAt` and `releaseUrl` from the GitHub release, so consumers other than the picker — a download page, for example — can answer "which versions exist, which are supported, when each was released, and where it is" from one document.

`/versions.json` is served with `Access-Control-Allow-Origin: *`, and the publisher mirrors the assembled document to a public Vercel Blob store after each run, assembled from the Global Config store with the same function the router uses, so the bytes match the router's document except `generatedAt`.
The `deployment` field of every item is an https URL that may carry a path prefix: for the Blob archive it is the store origin plus `versions/<id>/<sha>`, the immutable prefix that publish wrote, and the router joins the request path to it.
Every item also records `engine`, the docs-engine commit that built it, so "what is live" is fully described by a content commit and an engine commit.
External consumers read the mirror, which stays reachable while the docs host is behind Deployment Protection and does not depend on the router's availability; the picker reads the edge function.

### 2. Router (sub-project S1)

A new Vercel project, `coder-docs-router`, is the router and shell; the stitched `coder-docs` project stays live until cutover, which is a change of the coder.com reverse-proxy target.

- A request whose first segment is `@<id>` is matched against the manifest as one whole path segment, because line, tag, and `main` ids never contain a slash, and rewritten to `<deployment>/@<id>/<rest>` on the archive deployment for that version.
- A request with no `@` prefix is rewritten to the mainline line's deployment, which is built at the root.
- `/@<mainline id>/<rest>` is rewritten to the same deployment with the prefix stripped, so explicit links to the mainline by id keep working.
- Unknown ids fall through to the router's 404 page.
- `/versions.json` is the edge function above.
- `/_next/*` and other unprefixed asset paths go to the mainline deployment; `/@<id>/_next/*` goes to that version.
- An optional base path (`/beta-docs` for the beta) is stripped before matching and forwarded unchanged.

Requests are proxied, so the reader's URL never changes.
The archive is a private Vercel Blob store, so the router does what a web host used to do: it maps a directory path to its `index.html`, redirects a page path without a trailing slash, reads the object with the Blob SDK's `get()` through the store connected to the router project (OIDC, no long-lived token in the router), streams it to the reader, and sets the security and CSP headers on the response.
The router stays behind Deployment Protection until the security review passes; the archive is never readable except through the router, and public exposure is governed by the router alone.
Because the proxy reads Global Config on each request, publishing a version never redeploys the router.

### 3. Single-version build and the publish pipeline (sub-project S2)

**Build mode.** `apps/docs` gains a single-version build: the publisher checks out `docs/` sparsely at the resolved commit and hands the tree to the build through `DOCS_ROOT`, the version list is set to that one version, and one `next build` runs.
The mainline line builds with an empty base URL (root pages); every other version builds under `/@<id>/`.
The pass reuses the machinery that ships today — synchronous `.source/` regeneration, a cold `.next`, and the page-count assertion against the sync's own page list — but there is no stitch and no cross-version slug manifest: the picker fetches its data at runtime and resolves same-page targets with a request (component 4).
Each version carries its own search index, so search covers the version being read rather than only the latest.
Every non-mainline build sets Next's `assetPrefix` to `/@<id>`; the mainline build keeps the default.
Under the beta base path the export is laid out under `/beta-docs/`, with the version's `_next/` and `api/search` under its asset prefix, so a request for any of them routes to that version.

**Archive store.** The archive is a private Vercel Blob store, `docs-versions-archive`, holding the laid-out static export of every published version under an immutable prefix, `versions/<id>/<sha>/`, with per-file content types and cache headers set at upload.
These prefixes are the production content: the router serves them to readers under one host, and together they are the stitched site rebuilt one part at a time.
A Blob store has no retention policy: an object stays until something deletes it, which is the property the archive needs, and the store is backed by S3 with eleven nines of durability.
Vercel deployments were the first design for the archive and were dropped on 2026-09-04: Vercel removed the Unlimited retention option on 15 October 2025, the longest policy is now 3 years, and an expired deployment returns 410, so no arrangement of deployments or aliases could promise that a frozen tag stays published for as long as Coder is a Vercel customer.
A publish writes a new prefix and then flips the manifest, so a reader never sees a half-uploaded version and rolling back is a manifest edit; a tag prefix is written once and never rewritten; a line or `main` gains a new prefix on every publish, and a cleanup step deletes prefixes the manifest no longer references once they are older than seven days.

**Publisher workflow** (docs-engine, `publish-version.yml`), input: a coder/coder ref.

1. Resolve the ref to a commit with `git ls-remote`; check out `docs/` sparsely at that commit.
2. For a tag: if `tag_<id>` already exists in Global Config, stop (a tag is published once).
3. Build the version (root variant when the ref is the mainline line) and lay it out for the archive.
4. Upload every file to the store under `versions/<id>/<sha>/`, plus a small index listing every uploaded path and its hash.
5. Verify the upload by reading the landing page and the search index back through the same mapping the router uses; stop if either is missing.
6. Send one `PATCH …/items` request upserting the version's Global Config item (with its `deployment` prefix, `sha`, and `engine`), plus `mainline` when the ref is the mainline line and `support` every run.
7. Refresh the public mirror of `/versions.json` and delete archive prefixes the manifest no longer references that are older than seven days.
8. When a new line becomes mainline, publish the previous mainline line again under its prefix; that is the only time a version is built twice.

As built, steps 1 and 3 run in a `build` job that holds no write-scoped secret, since it compiles untrusted coder/coder content; steps 2 and 4 through 8 run in a `publish` job, bound to the `docs-publish` environment, that regenerates the plan itself from its own engine-only checkout rather than trusting anything `build` could have touched on disk while running untrusted content through the plugin chain.
Because `build` cannot read the manifest to know whether a tag is already published, step 2's check runs after step 1's build completes, not before it: a tag that turns out to be already published still pays for one wasted build.

Concurrency is one publish per ref (later pushes to the same line queue behind the running one and the newest wins).
The runner needs 16 GB: a pass peaks near 6 GB under an 8 GB limit, and the 7 GB standard GitHub runner leaves no margin.

**Triggers** (coder/coder, `docs-publish.yml` and `docs-publish-tags.yml`): on `push` to `main` and `release/**` when a file under `docs/` changed, excluding `docs/.style/`, and on tag pushes matching `v[0-9]+.[0-9]+.[0-9]+` (no path filter; pre-release tags such as `v2.37.0-rc.1` do not match), dispatch to docs-engine with the ref via a fine-grained token that can only start that workflow.
The two must be separate workflow files: GitHub combines `paths` with `tags` inside one `push:` block with AND, so a single file would apply the branch path filter to tag pushes and drop every release tag.
Every qualifying push publishes; there is no schedule or debounce, and a burst of merges to one ref collapses to the newest through the per-ref concurrency rule above.
Only refs of these shapes are ever published; the trigger filters everything else.

**Latency budget.** The design goal is that a docs change merged to coder/coder is live within minutes, so the pipeline never does more than the one version the push touched.
The budget for one publish is: checkout and dependency install about one minute with the Turbo remote cache warm, the single-version `next build` about two minutes, the upload of roughly 2,700 files under a minute, and the Global Config write with its ten-second propagation.
Five minutes from merge to live is the target; a publish that exceeds ten minutes is a regression to investigate.
Site changes (theme, components, engine packages) reach readers gradually, as each line republishes on its next docs change, or at once through the republish matrix.

**Rebuilding lines after docs-engine changes.** A change to the site itself (theme, components, engine packages) republishes every line and `main` from a matrix, never the tags: frozen tags keep the chrome they shipped with.
A manual workflow can republish tags for an emergency in the shared client code.

**Backfill.** Publish `main`, the mainline line, the supported lines, the remaining lines back to 2.9, then the 371 tags, ten-wide: roughly 420 two-minute builds, about 1.5 hours of wall time.
GitHub caps a single workflow matrix at 256 jobs, so the tags run as two separate matrix dispatches, chunked by minor-version parity (`Y % 2` of `vX.Y.Z`) rather than by list position, so a tag cut between the two dispatches never shifts which chunk any tag belongs to.

**Reconciliation.** Publish-on-push is the fast path; a scheduled reconciler is the guarantee that the archive matches GitHub.
Every hour it runs one `git ls-remote` against coder/coder and one manifest read, and builds nothing unless something is wrong.
A `release/X.Y` branch or `vX.Y.Z` tag at or above the 2.9 floor with no manifest entry is always dispatched for publishing.
A line or `main` whose GitHub head differs from the manifest `sha` is dispatched only when its docs tree (excluding `docs/.style/`) actually differs from the content at the manifest `sha`, not merely because the branch tip moved: `main` and release branches advance on plenty of non-docs commits, so a raw sha comparison alone would redispatch a rebuild of identical documentation every hour.
Publishes are idempotent per ref and commit, so re-dispatching is always safe; the reconciler also defers its whole dispatch cycle while a republish or backfill run is already in flight, and skips any ref that already has a queued or running publish of its own.
A tag whose GitHub commit differs from the manifest `sha` is never rebuilt automatically: a moved tag is the supply-chain signal the threat model names, so it is raised for a human and the published tag is left alone.
A manifest entry whose ref no longer exists, and a prefix whose upload index is missing or whose spot-checked files do not match it, are reported; a corrupt line is republished, a corrupt tag is flagged.
S2 does not implement this check; the reconciler built in S2 covers manifest-versus-GitHub drift only, and the prefix-integrity pass is a follow-up.
The publisher's own read-back verification (step 5 above) still guards every fresh publish before its manifest write; it does not catch damage to a prefix that happens after that write, which is what this follow-up would cover.
Versions built with an older `engine` than the current one are listed as informational drift; tags are never counted as drifted on engine grounds.
The reconciler keeps its findings in one GitHub issue that it opens when drift appears and closes when the archive is clean.

**Advisories without rebuilds.** A security advisory against a released version is a banner, not a rebuild: the manifest gains an `advisories` item later, the picker renders it at runtime from `/versions.json`, and the tag's static files stay frozen.

### 4. The version picker (sub-project S3)

A client component that replaces today's popover, fed by `/versions.json` on page load (relative URL, so it works through the router and degrades to "this version only" when a deployment is opened by its raw URL or the fetch fails).

Layout, from the top:

```
Supported
  v2.37 (GA) (MAINLINE)        ▸ v2.37.0
  v2.36 (HF 4) (STABLE)        ▸ v2.36.4, v2.36.3, …
  v2.35 (HF 7) (SECURITY)
  v2.34 (HF 9) (ESR)
  v2.29 (HF 19) (ESR)
──────────
Development
  main (DEVELOPMENT)
  v2.38 (DEVELOPMENT)
──────────
Unsupported
  v2.33 (HF 12)
  v2.32 (HF 11)
  …
  v2.9 (HF k)
```

- Supported and Unsupported sort by version descending; Development lists `main` first and then any development lines descending.
- Every line row has a chevron that expands the line's tags newest-first; a line with only `.0` still shows both the line and that single tag.
- The current version is highlighted; choosing a row navigates to the same page in that version when it exists and to that version's home otherwise, decided with a single `HEAD` request at click time, so no build ever needs to know another version's pages.
- A filter input matches the text outside parentheses as a prefix of the version string: `v2.2` shows lines 2.20–2.29 with their tags, `v2.27` narrows to that line and its tags, `main` shows the development branch.
- Keyboard navigation and listbox semantics match the current popover.

The picker's code ships inside each build and is therefore frozen per tag; its data is live.
Serving the picker's code at runtime too was considered and deferred: it would let a redesign reach frozen tags, at the cost of a live script dependency in every static page.

### 5. Pull request previews from coder/coder (sub-project S4)

A workflow in coder/coder, `docs-preview.yml`, runs on `pull_request` when `docs/**` changed and builds the pull request's own `docs/` directory with `apps/offlinedocs` — a single version from a directory, no git provider, no version picker — then publishes it as a protected preview and comments the URL on the pull request, updating one comment per PR.

The workflow is untrusted by construction:

- The workflow has two jobs.
  The build job compiles the pull request's markdown, which is itself build-time code execution against the engine's plugins, so it has no environment and no Vercel secret, and it refuses to start if one is visible to it.
  It uploads the Build Output directory as an artifact.
- The deploy job is bound to a GitHub Environment (`docs-preview`) whose required reviewers are people with write access; it does not start until one of them approves that run, matching the approval-gated checks coder/coder already uses.
  It checks out the engine only, never the content, treats the artifact as data, and uploads it with the Vercel CLI pinned in the lockfile.
- Secrets (the preview project's deploy token) live in that environment and are unavailable to the build job; fork pull requests additionally have no secrets at all under `pull_request`.
- Previews deploy to a dedicated protected project, `coder-docs-pr-preview`, never to the router or the archive.
- One preview per pull request head; a new commit cancels the previous run for that PR.

The runner needs 16 GB for the same reason as the publisher.

## Security summary

- Only `main`, `release/X.Y`, and non-pre-release `vX.Y.Z` refs of coder/coder are ever published: the publish workflow hard-codes the content repository and has no input to change it, and it validates the ref. Any holder of the dispatch token can still start a publish of such a ref.
- Untrusted pull request content is built in a job with no Vercel secret, is deployed only after a write-access approval by a separate job that never checks the content out, and lands only in the isolated preview project.
- The router and preview projects stay behind Deployment Protection until the security review passes; the archive store is private and readable only through the router, so the router alone decides public exposure.
- Tokens are single-purpose: the router reads the archive through the store connected to its project (OIDC, no long-lived token), the publisher holds the archive store's read-write token and a Global Config write token, and the coder/coder trigger holds a dispatch token that can start the publish workflow (and any other workflow in this repository that accepts a dispatch).

## Sequencing and cutover

1. **S4** ships first and independently; it needs nothing from the others and gives docs authors a preview immediately.
2. **S1** defines the manifest schema and stands up the router and Global Config alongside the current production deployment, which stays live.
3. **S2** publishes `main`, the mainline line, and the supported lines; a minimal runtime-fed picker ships with it so single-version builds are not shipped with a one-entry switcher.
4. Cutover: the coder.com reverse proxy points `/beta-docs` at the router; the stitched deployment remains the rollback target until the lines and tags are backfilled.
5. **S3** replaces the minimal picker with the nested, searchable one.
6. The stitched production build is retired; the local and CI parity e2e keeps using it until a per-version parity check replaces it.

## Testing

- Manifest: schema validation and derived-field tests (`support`, `hotfixes`, tag ordering, the development window).
- Router: middleware unit tests for path resolution (longest-first ids, mainline prefix stripping, unknown ids) and an integration test against a fake manifest.
- Publisher: a dry-run mode that builds and prints the manifest write without uploading; idempotence for tags; the upload index verified by reading back through the router's mapping.
- Reconciler: unit tests over fixture ref lists and manifests for each drift category (behind, missing, moved tag, orphan, corrupt, engine drift).
- Picker: label derivation, section assignment, filter semantics (`v2.2`, `v2.27`, `main`), `HEAD` fallback, degraded mode without the manifest.
- Previews: one pull request by an organization member and one from a fork, showing that neither builds before approval and that the approved build lands only in the preview project.

## Decisions taken

- The archive is a private Vercel Blob store (2026-09-04), chosen over Vercel deployments because Unlimited retention no longer exists and over AWS S3 to add no vendor; the artifact format (`/@<id>/` prefix plus manifest) is unchanged, so moving the archive to another object store later is a change of upload target.
- The mainline line is built at the root; every other version under its prefix; a GA costs two rebuilds.
- Lines track branch tips; tags are frozen; a line with a branch but no release is Development.
- Frozen tags are not rebuilt for site changes except by a manual emergency workflow.
- The picker's code is frozen per build; its data is live.
- Every version, including release-branch heads and `main`, lives in the archive store under an immutable per-publish prefix; the manifest flip is the atomic publish and the rollback (2026-09-04).
- A tag prefix is written once and never rewritten; lines and `main` are rewritten into new prefixes on every publish; unreferenced prefixes are deleted after seven days (2026-09-04).
- A scheduled reconciler keeps the archive in step with GitHub and never rebuilds a moved tag on its own (2026-09-04).
- The publisher and preview workflows run on Depot 16 GB runners (`depot-ubuntu-22.04-4`), which the organization already uses (2026-09-03).
- Every qualifying push publishes immediately: `main` and `release/**` when `docs/` changed outside `docs/.style/`, and every `vX.Y.Z` tag; no schedule or debounce (2026-09-03).

## Open decisions for Nick

None outstanding.

## Out of scope

- On-demand rendering of arbitrary refs; previews cover authors.
- Deduplicating framework chunks across versions.
- Changes to `apps/offlinedocs` beyond what the preview workflow needs.
