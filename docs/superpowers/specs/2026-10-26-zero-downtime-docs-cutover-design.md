# Zero-downtime cutover: coder.com/docs moves to the docs engine

Status: draft design, for review.
Owner: Nick Vigilante.
Companions: `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` (the archive, the manifest, the router), `docs/superpowers/specs/2026-09-15-beta-docs-banner-design.md` (the `banner` item), coder/coder.com#1149 (the coder.com switch).

## Goal

Move `coder.com/docs` from coder.com's classic renderer to the docs engine without a minute in which `/docs` or `/beta-docs` serves an error, a 404 for a page it served before, or a half-published site.

Every step before the switch is invisible to readers.
The switch itself is one coder.com deployment, and undoing it is one coder.com rollback.

## Why the runbook's plan has downtime

The cutover runbook moves the one existing site from `/beta-docs` to `/docs` in place: set `DOCS_BASE_PATH=/docs` and `ROUTER_BASE_PATH=/docs`, republish every line, then merge coder/coder.com#1149.
The base path is baked into every build, so that plan has two outages:

- `/beta-docs` is broken from the moment the router's base path changes until coder.com's redirects land, because every archived version still references `/beta-docs/...` assets and the router no longer answers there.
- Every tag 404s under `/docs` until it is republished (227 tags at or above the 2.9 floor, hours of publishing), because a tag built for `/beta-docs` cannot be served at `/docs`.

The code confirms the base path cannot be shared:

- `apps/docs/next.config.mjs` sets Next's `basePath` and `assetPrefix` from `DOCS_BASE_PATH`, so every page, `_next/` asset, image, favicon, Markdown twin, `llms.txt` and sitemap URL carries it.
- `archive:layout` places the export under the base path, so archive keys are `versions/<id>/<sha>/<base path>/...` (`apps/docs/scripts/publish/upload.mjs` takes the prefix without it, and the layout step adds it below the prefix).
- The router strips `ROUTER_BASE_PATH` before matching and keeps it in the archive key (`apps/router/README.md`, "Routing rules"), and `next.config.ts` compiles the static redirects against it at build time.
- `DOCS_SITE_URL` is baked into canonical links, `og:url` and the mainline sitemap.

So one archive cannot serve both paths, and "make the router serve both base paths" (the runbook's alternative) would still need a second build of every version.
The design therefore runs two complete, independent sites side by side.

## Decisions

These are Nick's, recorded here so the design can be checked against them.

1. `/beta-docs` (the current engine site) and `/docs` (a new engine site) run at the same time.
   `/docs` is smoke tested on its own router and on a coder.com preview before anything public changes.
2. `/beta-docs` → `/docs` 301 redirects come later, in a separate coder.com PR, after `/docs` has been watched in production.
3. Search covers only the version being read at launch (no cross-version index).
4. Sitemap and robots, and analytics with the consent manager, block launch.
   They are turned on for the `/docs` site only.

## Architecture

```text
                       coder.com (Vercel, coder/coder.com)
             ┌───────────────────────┴─────────────────────────┐
     /beta-docs/* rewrite                               /docs/* rewrite (after #1149)
             │                                                  │
  coder-docs-router                                 coder-docs-router-docs        (new)
  ROUTER_BASE_PATH=/beta-docs                       ROUTER_BASE_PATH=/docs
  ROUTER_NOINDEX=1 (new)                            DOCS_ANALYTICS=1
      │            │                                    │            │
  docs-versions  docs-versions-archive          docs-versions-docs  docs-versions-archive-docs   (new)
  (Global Config) (private Blob)                (Global Config)     (private Blob)
      ▲            ▲                                    ▲            ▲
      └──── publish-site.yml, site=beta ────┐  ┌──── publish-site.yml, site=docs ────┘
            environment docs-publish        │  │     environment docs-publish-docs (new)
                                            │  │
                  publish-version.yml (fan-out over vars.DOCS_SITES)
                    ▲                        ▲                       ▲
           coder/coder push triggers   reconcile-versions.yml   humans
           (unchanged)                 (matrix over sites)
```

### Reused unchanged

- `apps/docs`: the build already takes `DOCS_BASE_PATH`, `DOCS_SITE_URL` and `DOCS_ANALYTICS` from the environment, and already emits the mainline sitemap and per-version `noindex` from `DOCS_SITE_URL`.
- `apps/router`: one codebase, deployed twice; base path, analytics CSP and redirects already come from per-project environment variables.
- `packages/docs-manifest`: the CLI already reads the store id and token from the environment, so pointing it at a second store is configuration.
- `upload.mjs`, `verify.mjs`, `cleanup.mjs`, `mirror.mjs`, `items.mjs`, `rollback.mjs`, `plan.mjs`: each works against whichever store, token and manifest its environment names.
- The coder/coder trigger workflows: they dispatch `publish-version.yml -f ref=<ref>` and keep doing exactly that.
- The search index: each build indexes its own version, which is the accepted launch behavior.

### New

- A second set of hosted resources: one Vercel project, one Global Config store, two Blob stores, one GitHub environment.
- A checked-in site table, `apps/docs/scripts/publish/sites.mjs`, as the one place a site's base path, public URL, router URL, environment and build flags live.
- A `site` dimension through the publish workflows, with `publish-version.yml` becoming a fan-out over the sites in `vars.DOCS_SITES`.
- A `ROUTER_NOINDEX` switch on the router, which sends `X-Robots-Tag: noindex` on every response.
- A smoke URL separate from the canonical site URL, so the `/docs` site can be smoke tested on its router's own host before coder.com sends any traffic to it.

## Per-site configuration

| Setting                          | `beta` site                                        | `docs` site                                                                     | Set in                                     |
| -------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------ |
| Site id                          | `beta`                                             | `docs`                                                                          | `sites.mjs`                                |
| `DOCS_BASE_PATH` (build)         | `/beta-docs`                                       | `/docs`                                                                         | `sites.mjs`                                |
| `DOCS_SITE_URL` (build)          | `https://coder.com/beta-docs`                      | `https://coder.com/docs`                                                        | `sites.mjs`                                |
| Router URL (tag-skip check)      | `https://coder-docs-router.coderite.app/beta-docs` | `https://coder-docs-router-docs.coderite.app/docs`                              | `sites.mjs`                                |
| Smoke URL                        | `https://coder.com/beta-docs` (the site URL)       | router URL until the switch, then `https://coder.com/docs`                      | `DOCS_SMOKE_URL` environment variable      |
| GitHub environment               | `docs-publish`                                     | `docs-publish-docs`                                                             | `sites.mjs`                                |
| Drift tracking label             | `docs-archive-drift`                               | `docs-archive-drift-docs`                                                       | `sites.mjs`                                |
| Global Config store              | `docs-versions`                                    | `docs-versions-docs`                                                            | environment variable                       |
| Archive Blob store (private)     | `docs-versions-archive`                            | `docs-versions-archive-docs`                                                    | environment secret, project connection     |
| Mirror Blob store (public)       | `docs-versions-mirror`                             | `docs-versions-mirror-docs`                                                     | environment secret                         |
| Vercel project                   | `coder-docs-router`                                | `coder-docs-router-docs`                                                        | Vercel                                     |
| Router production domain         | `coder-docs-router.coderite.app`                   | `coder-docs-router-docs.coderite.app`                                           | Vercel                                     |
| `ROUTER_BASE_PATH`               | `/beta-docs`                                       | `/docs`                                                                         | Vercel project environment                 |
| `ROUTER_NOINDEX`                 | `1`                                                | unset                                                                           | Vercel project environment                 |
| Analytics in the build           | off                                                | on                                                                              | `sites.mjs` (`analytics`)                  |
| `DOCS_ANALYTICS` on the router   | unset                                              | `1`                                                                             | Vercel project environment                 |
| Sitemap                          | emitted by the mainline, not listed anywhere       | emitted by the mainline, listed in coder.com's `robots.txt` by #1149            | build (`DOCS_SITE_URL`), coder.com         |
| Beta banner (`banner` item)      | on until the switch, then off                      | never written, so never shown                                                   | that site's manifest                       |
| Search                           | per version                                        | per version                                                                     | build (unchanged)                          |
| `DOCS_SEMANTIC_SEARCH`           | shared repository variable                         | shared repository variable                                                      | repository variable (unchanged)            |
| `DOCS_UPLOAD_CONCURRENCY`        | shared repository variable (`32` today)            | shared repository variable                                                      | repository variable (unchanged)            |

Why each switch sits where it does:

- Base path, site URL, router URL, environment and analytics are in a checked-in table rather than repository variables, because `build` has no environment and so could only read repository-level values, which are one per repository.
  A table is also reviewable: turning analytics on for `/docs` is a one-line PR that security can sign off on.
- The smoke URL is an environment variable because it flips once, at the switch, and flipping it back is part of the rollback; it must not need a PR during the watch window.
- `noindex` is a router variable rather than a build flag because frozen tags cannot be rebuilt, and because it has to be turned on for `/beta-docs` without republishing anything.
  `main` does not send `X-Robots-Tag` today; if a change in flight adds it unconditionally, it has to become this switch instead.
- Sitemap needs no engine switch.
  Every mainline build emits `<base path>/sitemap.xml` from `DOCS_SITE_URL`, so the `/docs` site gets `https://coder.com/docs/sitemap.xml` as soon as its mainline is published.
  What makes it count is coder.com's `robots.txt` naming it (in #1149) and Search Console being told; the beta sitemap stays unlisted, and its pages carry `X-Robots-Tag: noindex` anyway.
- The banner needs no engine switch either: it is read at runtime from each site's own manifest, and the `docs` manifest never gets a `banner` item.

## Code changes

All in this repository unless named otherwise.
Sizes are rough added-plus-changed lines, tests included.

### 1. The site table (about 120 lines)

`apps/docs/scripts/publish/sites.mjs` exports the two sites as frozen objects with the fields in the table above, and a CLI that prints one site's values in `GITHUB_OUTPUT` form (`node scripts/publish/sites.mjs --site docs`) or every site listed in a JSON array as a matrix (`--matrix '["beta","docs"]'`).
It refuses an unknown site id and a list that names one twice.
`sites.test.mjs` checks that each site URL ends with its base path (the check PR #214 adds for a repository variable), that router URLs end with the same base path, that ids, environments, labels and base paths are unique, and that every base path passes `normalizeRouterBasePath`.
It is dependency-free so the secret-free `check` job can run it straight from its sparse checkout.

### 2. `publish-site.yml`: today's `publish-version.yml`, per site (about 80 lines changed)

The current body of `publish-version.yml` moves, unchanged in order and security properties, to a new reusable workflow `.github/workflows/publish-site.yml` with a required `site` input beside `ref`, `runner`, `force` and `fresh_build_id`.
Changes inside it:

- `check` runs `sites.mjs --site "$SITE"` and exposes `base_path`, `site_url`, `router_url`, `environment` and `analytics` as job outputs.
  `published.mjs` reads `versions.json` from `router_url`, not `site_url`: before the switch `https://coder.com/docs/versions.json` is the classic site, which would fail open and build every already-published tag again.
- `build` takes `DOCS_BASE_PATH`, `DOCS_SITE_URL` and `DOCS_ANALYTICS` from `needs.check.outputs` instead of `vars.DOCS_BASE_PATH`, the hard-coded URL and `vars.DOCS_ANALYTICS`.
  The outputs are captured before any content is on disk, the same argument the workflow already makes for `kind`, `id` and `root`.
  The empty-base-path refusal stays.
- `publish` binds `environment: ${{ needs.check.outputs.environment }}` and reads its base path from the same outputs, so `build` and `publish` cannot disagree about it.
- The smoke step requests pages from `vars.DOCS_SMOKE_URL || needs.check.outputs.site_url` and checks sitemap `<loc>` entries against the site URL.
- The previous-mainline dispatch passes `-f site="$SITE"`.

`apps/docs/scripts/publish/smoke.mjs` gains a `--serve-url` argument (default: `--site-url`) for the origin it requests, while `--site-url` keeps deciding what a sitemap `<loc>` must start with (about 30 lines with tests).
Without that split the router-host smoke would fail every mainline publish, because the sitemap names `https://coder.com/docs/...`, not the router host.

### 3. `publish-version.yml` becomes the fan-out (about 60 lines)

It keeps its name and its `workflow_dispatch` inputs, so the coder/coder triggers keep working untouched, and gains `site` (`all`, `beta` or `docs`; default `all`).
A first job resolves `all` to `vars.DOCS_SITES` (a JSON array; unset means `["beta"]`, so merging this changes nothing until the variable is set) and builds the matrix through `sites.mjs --matrix`.
A second job calls `publish-site.yml` once per site, with job-level concurrency `publish-${{ matrix.site }}-${{ inputs.ref }}` and `cancel-in-progress: true`, which is today's per-ref rule made per site.
`run-name` becomes `Publish <ref> (<site>)`, so a run started without a site reads `Publish main (all)`.
The `workflow_call` trigger is dropped: the batch workflows call `publish-site.yml` directly.

The two sites build and upload independently, so a failure in one never blocks or rolls back the other.
Implementation must confirm that job-level `concurrency` on a job that `uses:` a reusable workflow behaves as the workflow-level group does today; if it does not, the group moves to the jobs inside `publish-site.yml`.

### 4. `reconcile-versions.yml` per site (about 70 lines changed)

- A first job builds the matrix from `vars.DOCS_SITES` through `sites.mjs`; the existing job runs once per site, bound to that site's environment, against that site's manifest.
- It dispatches `publish-version.yml -f ref=<ref> -f site=<site>`.
- Its per-ref dedupe skips a ref that has a queued or running `Publish <ref> (<site>)` or `Publish <ref> (all)`.
- The deferral while a `republish-lines` or `backfill-versions` run is in flight stays global, as today.
- Its tracking issue uses the site's label (`docs-archive-drift` or `docs-archive-drift-docs`), so each site keeps its own issue.
- The configuration check names the site's environment in its error message.

### 5. `republish-lines.yml` and `backfill-versions.yml` (about 30 lines)

Each gains a required `site` input (`beta` or `docs`, no `all`): republish enumerates from that site's manifest, so it binds that site's environment, and backfill is run once per site on purpose, since the `docs` backfill is a one-off.
Both call `publish-site.yml` directly with `site`, which keeps nesting at two levels and avoids a matrix inside a matrix.
The `max_parallel` defaults stay; the Blob rate limit is per store, so the two sites no longer compete for it.

### 6. The router's `noindex` switch (about 60 lines)

`apps/router/next.config.ts` adds a `headers()` rule for `/:path*` that sets `X-Robots-Tag: noindex` when `ROUTER_NOINDEX` is `1` or `true`, and none otherwise.
`ROUTER_NOINDEX` is declared in `turbo.json` for the router build beside `ROUTER_BASE_PATH`, since Next reads it at build time.
`next-config.test.ts` covers both states, and `scripts/smoke.mjs` reports the header so the stand-up check can assert it.
coder.com sets no `X-Robots-Tag`, so the router's value passes through its rewrite the way `Cross-Origin-Opener-Policy` does; the #1149 preview confirms it.

### 7. The weekly header check (about 20 lines, after the switch)

`security.yml`'s production header check gains a matrix over `https://coder.com/beta-docs` and `https://coder.com/docs` through `HEADERS_CHECK_BASE_URL`.
It lands after the switch, in the post-switch PR, because before the switch `coder.com/docs` is the classic site and the check would open a drift issue every week.

### 8. Documentation (about 150 lines)

`apps/docs/README.md` ("Blob stores", "GitHub environment", "Republish and backfill", "Reconciler", "Serving through coder.com"), `apps/router/README.md` ("Environment", "Standing it up") `ARCHITECTURE.md` ("Public docs site") and `AGENTS.md` (which names `coder.com/beta-docs` as the site's home) describe two sites and the site table.
The `vars.DOCS_BASE_PATH` repository-level rule in `apps/docs/README.md` is replaced by the site table.
The repository variables `DOCS_BASE_PATH` and `DOCS_SITE_URL` are deleted after the engine PR merges and one publish per site has succeeded.

### 9. coder/coder.com#1149 (revised, about 40 lines changed there)

The PR stays the switch, with four changes:

- The `/docs` rewrite destination becomes `https://coder-docs-router-docs.coderite.app/docs` (the new router), not the beta router.
- The `/beta-docs` rewrites, their header rules and the trailing-slash exemption stay, pointing at the beta router as today.
- The `/beta-docs` → `/docs` redirects move out to a separate PR (step 10 below), with their tests.
- The `/docs` page CSP carries the analytics origins from `docsContentSecurityPolicy({ analytics: true })` in `@coder/docs-config`, since coder.com's rule replaces the router's header.

Its "Merge order" section is replaced by the sequence below, and its QA section can now be run on the preview before merge.

### Engineering estimate

| Work                                                   | Estimate      |
| ------------------------------------------------------ | ------------- |
| Site table and tests                                   | 0.5 day       |
| `publish-site.yml` split, fan-out, smoke URL split     | 1.5 days      |
| Reconciler per site                                    | 1 day         |
| Republish and backfill `site` input                    | 0.25 day      |
| Router `noindex` switch                                | 0.5 day       |
| Documentation                                          | 0.5 day       |
| Review rounds on the engine PR                         | 1 day         |
| #1149 revision and the separate redirect PR            | 0.5 day       |
| Header-check matrix and post-switch PR                 | 0.25 day      |
| **Engineering total**                                  | **6 days**    |

Wall-clock time on top of that: about an hour of admin setup (needs a repository admin), about 50 minutes to publish `main` and the 30 lines to the new site, roughly 8 to 11 hours for the 227 tags at three publishes at a time (each publish takes 8 to 9 minutes today), half a day of smoke testing, and a seven-day watch before the redirect PR.
Realistic calendar time from approval to the switch is about two weeks, most of it review and the overnight backfill.

## Admin and setup (Nick, or a repository admin where noted)

Run these once, after the engine PR has merged and before step 3 of the sequence.
`codercom` is the Vercel team slug; `team_...` stands for its id.

### Vercel: the router project

```sh
vercel project add coder-docs-router-docs --scope codercom
```

Then in the dashboard for `coder-docs-router-docs`:

1. Settings → General: Root Directory `apps/router`, Framework Preset Next.js, connected to `coder/docs-engine`, production branch `main`.
2. Settings → Deployment Protection: Vercel Authentication on "Standard protection", so only the production domain is public, as on `coder-docs-router`.
3. Domains: add `coder-docs-router-docs.coderite.app` (`vercel domains add coder-docs-router-docs.coderite.app coder-docs-router-docs --scope codercom`).

Environment variables, from a directory linked to the project (`vercel link --project coder-docs-router-docs --scope codercom`):

```sh
printf '/docs' | vercel env add ROUTER_BASE_PATH production --scope codercom
printf '/docs' | vercel env add ROUTER_BASE_PATH preview --scope codercom
printf '1' | vercel env add DOCS_ANALYTICS production --scope codercom
vercel env add DOCS_GITHUB_TOKEN production --scope codercom   # optional, same read-only token as the beta router
```

On the existing `coder-docs-router` project, once the engine PR has merged:

```sh
printf '1' | vercel env add ROUTER_NOINDEX production --scope codercom
```

Then redeploy both projects (`vercel deploy --prod` from `apps/router` in each linked directory, or a push to `main`).

### Vercel: the stores

```sh
export VERCEL_TOKEN=... VERCEL_TEAM_ID=team_...
pnpm --filter @coder/docs-manifest manifest create --slug docs-versions-docs
```

Record the printed id; it is `DOCS_VERSIONS_GLOBAL_CONFIG_ID` for the `docs` site.

In the dashboard (Storage → Create Database → Blob), create `docs-versions-archive-docs` as **private** and `docs-versions-mirror-docs` as **public**.

Connections:

1. Connect `docs-versions-docs` to `coder-docs-router-docs` with the variable name `DOCS_VERSIONS_GLOBAL_CONFIG`, all environments.
2. Connect `docs-versions-archive-docs` to `coder-docs-router-docs`, all environments, without a token variable (the router reads through OIDC).
3. Connect both new Blob stores to the holder project `docs-publish-tokens` with token variables ticked, then read them with `vercel env pull` from a directory linked to `docs-publish-tokens`.
   Vercel prefixes a second connection's variable, so expect names such as `DOCS_BLOB_READ_WRITE_TOKEN`; the GitHub secrets below keep the names the workflow reads.

Create a new Vercel access token named `docs-publish-docs` for the manifest writes, so the two sites' write tokens can be revoked separately.

### GitHub: the environment (needs a repository admin)

```sh
gh api -X PUT repos/coder/docs-engine/environments/docs-publish-docs \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true' > /tmp/env.json
gh api -X POST repos/coder/docs-engine/environments/docs-publish-docs/deployment-branch-policies \
  -f name=main -f type=branch > /tmp/policy.json
```

No required reviewers: the reconciler dispatches into it unattended, as into `docs-publish`.

Secrets and variables, all environment-scoped:

```sh
gh secret set BLOB_READ_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine          # docs-versions-archive-docs
gh secret set BLOB_READ_WRITE_TOKEN_MIRROR --env docs-publish-docs --repo coder/docs-engine   # docs-versions-mirror-docs
gh secret set DOCS_VERSIONS_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine      # the docs-publish-docs Vercel token
gh variable set VERCEL_TEAM_ID --env docs-publish-docs --repo coder/docs-engine --body team_...
gh variable set DOCS_VERSIONS_GLOBAL_CONFIG_ID --env docs-publish-docs --repo coder/docs-engine --body <id from manifest create>
gh variable set DOCS_SMOKE_URL --env docs-publish-docs --repo coder/docs-engine --body https://coder-docs-router-docs.coderite.app/docs
```

Turning dual publishing on is one repository variable, set at step 3 of the sequence:

```sh
gh variable set DOCS_SITES --repo coder/docs-engine --body '["beta","docs"]'
```

The engine PR treats an unset `DOCS_SITES` as `["beta"]`, so merging it changes nothing until this is set.

### coder.com

No new coder.com environment variable is needed: the router host is a literal in `next.config.js`, per Vercel's rewrite guidance.
Search Console: after the switch, submit `https://coder.com/docs/sitemap.xml` and remove `https://coder.com/docs-sitemap.xml`.

## Cutover sequence

Each step names what readers see and how to undo it.
Nothing a reader of `/docs` or `/beta-docs` can reach changes until step 7, apart from search engines being told not to index `/beta-docs` at step 2.

0. **Freeze the launch engine.**
   Land every launch-blocking engine change (analytics, redirects, classic anchors, the fixes in flight), and get security's sign-off on the analytics CSP.
   Tags are frozen at their first build, so this gates step 4.
   Readers: nothing.
   Rollback: not applicable.
1. **Merge the engine PR** (code changes 1 to 6 and 8).
   With `DOCS_SITES` unset every publish goes to `beta` only, exactly as today.
   Readers: nothing.
   Rollback: revert the PR.
2. **Stand up the `docs` site** (admin setup above).
   Deploy `coder-docs-router-docs`; set `ROUTER_NOINDEX=1` on `coder-docs-router` and redeploy it; check that `curl -sI https://coder.com/beta-docs/` shows `x-robots-tag: noindex`.
   Readers: nothing; `/beta-docs` drops out of search results over the following weeks, which is intended.
   Rollback: unset `ROUTER_NOINDEX` and redeploy; delete the new resources, which nothing references yet.
3. **Turn on dual publishing**: set `DOCS_SITES` to `["beta","docs"]`.
   From now on every coder/coder push, reconciler run and manual publish goes to both sites.
   Readers: nothing.
   Rollback: set `DOCS_SITES` back to `["beta"]`.
4. **Fill the `docs` site**: `backfill-versions.yml` with `site=docs` and `lines=true`, then with `tags=true` and `tag_chunk=0`, then with `tag_chunk=1`.
   Order does not matter, since nobody reads this site yet.
   Readers: nothing; the site answers only on its router host.
   Rollback: cancel the runs; the archive and manifest belong to the new site alone.
5. **Smoke test the router host.**
   Run `ROUTER_URL=https://coder-docs-router-docs.coderite.app/docs node apps/router/scripts/smoke.mjs`.
   Check by hand: the mainline, `/docs/v2.38/`, an older line, a tag, `/docs/@main/`, a classic `@v` form, an `.md` twin, `llms.txt`, `sitemap.xml`, `versions.json`, search, the Osano banner, and no `x-robots-tag`.
   Run `url-parity.mjs --live https://coder-docs-router-docs.coderite.app/docs --repo ../coder` and get every delta fixed or approved.
   Readers: nothing.
   Rollback: fix and republish; nothing public depends on it.
6. **Test the switch on a coder.com preview.**
   Revise coder/coder.com#1149 as described above; its Vercel preview already rewrites `/docs` to the populated new router.
   Run its QA there: `/docs/install/`, `/docs/code-server/termux`, a classic redirect, `/docs/llms.txt`, `/docs/install.md`, the Osano banner on a page, and `/beta-docs/install/` still served by the beta site with `x-robots-tag: noindex`.
   Compare the `/docs` page CSP in DevTools with `docsContentSecurityPolicy({ analytics: true })`, since `headers-check.mjs` cannot get past the preview's Vercel login.
   Readers: nothing.
   Rollback: not applicable.
7. **The switch: merge #1149.**
   On its production deployment `/docs` is the engine and `/beta-docs` is unchanged.
   Then set `DOCS_SMOKE_URL` on `docs-publish-docs` to `https://coder.com/docs`, and write `banner.enabled: false` to the `beta` manifest (`docs-versions`), since its link back to "the classic docs site" now leads to the engine.
   Readers: `/docs` is the new engine.
   Rollback: Vercel instant rollback of coder.com to its previous production deployment (seconds), then revert #1149 so the next deploy keeps it; set `DOCS_SMOKE_URL` back to the router URL; write the banner back on.
8. **Watch for seven days**: router logs and runtime errors on `coder-docs-router-docs`, 404 rates, Search Console coverage, and a live URL-parity run against `https://coder.com/docs`.
   Merge the post-switch PR (the header-check matrix and README wording).
   Readers: as step 7.
   Rollback: as step 7.
9. **Redirect `/beta-docs`**: merge the separate coder.com PR that 301s `/beta-docs` and `/beta-docs/:path` to `/docs`, keeping the version prefix and trailing slash, placed after `redirects.json`, with the tests taken out of #1149.
   Readers: `/beta-docs` links land on `/docs`.
   Rollback: revert the redirect PR; the beta site serves `/beta-docs` again on the next deploy.
10. **Stop publishing to `beta`**: set `DOCS_SITES` to `["docs"]`.
    Readers: nothing; the beta router keeps serving whatever still reaches it.
    Rollback: set `DOCS_SITES` back to `["beta","docs"]`; the beta reconciler catches the site up within hours.
11. **Retire the beta site**, no sooner than a month after step 9: delete the `/beta-docs` rewrites from coder.com (the 301s stay), then the `coder-docs-router` project, `docs-versions`, both beta Blob stores and the `docs-publish` environment.
    Readers: nothing.
    Rollback: none once deleted, which is why it is last and waits a month.

## Risks

- **Two sites drift apart.**
  Between steps 3 and 10 every publish runs twice, and one site can fail while the other succeeds.
  Each site's reconciler compares its own manifest with GitHub and catches its site up within hours, and each site has its own drift issue.
- **Smoking `/docs` through coder.com before the switch.**
  `https://coder.com/docs/...` is the classic site until step 7, which answers `text/html` 200 for many of the same paths, so a smoke through it would pass falsely or roll back good publishes.
  That is why `DOCS_SMOKE_URL` exists and is flipped only at step 7.
- **Tags freeze with the engine they were built with.**
  A launch blocker that lands after step 4 reaches tags only through `republish-lines.yml` with `tags: true`, which rebuilds every tag (hours).
  Step 0 exists to avoid that.
- **The new router host is public before the switch.**
  `coder-docs-router-docs.coderite.app/docs` serves the full site from step 2 on, as `coder-docs-router.coderite.app/beta-docs` does today.
  Its pages' canonical links name `https://coder.com/docs`, so a crawler that finds it is told where the pages belong; nothing links to it.
- **Both routers deploy from the same `apps/router` on every push to `main`.**
  A router change reaches both sites at once; each project keeps its own instant rollback.
- **coder.com's edge cache after a rollback.**
  coder.com caches proxied docs responses for a minute (`x-vercel-enable-rewrite-caching`); after an instant rollback, readers may see the engine for up to that minute.
- **Double Actions usage.**
  Every publish builds twice during the transition; at 8 to 9 minutes a publish this is a few hours of runner time a day, and the backfill adds roughly 35 runner-hours once.
- **The coder.com CSP and the router's analytics list must match.**
  coder.com's `/docs` rule replaces the router's header, so a vendor added in one and not the other blocks that vendor's script; the weekly header check covers `/docs` from step 8.

## Open questions

1. Names: are `coder-docs-router-docs`, `docs-versions-docs`, `docs-versions-archive-docs`, `docs-versions-mirror-docs` and `docs-publish-docs` acceptable?
   They read as "the `/docs` copy" and stay correct after the beta site is gone; the alternative is neutral names (for example `docs-site-*`) chosen for the long term.
2. PR #214 reads the site URL from a repository variable and checks it against the base path; this design replaces both repository variables with the site table.
   Close #214, or merge it first and remove the variables in the engine PR?
3. Does the `docs` site need its own mirror store?
   It is designed in so the two sites share no state (`mirror.mjs` writes one fixed key), but if nothing outside the docs host reads the beta mirror today, the `docs` site could skip the mirror until a consumer needs it.
4. coder/coder's PR previews link to `coder.com/docs/@<branch>`, which the classic renderer serves and the engine does not.
   Is losing those links at the switch acceptable, or does the engine's preview path have to land first?
5. Should the beta site show a "these docs have moved" banner between steps 7 and 9, instead of turning the banner off?
   It needs a new message only (the `banner` item already carries one), but the link text still says "classic".
6. Is a month the right wait between the redirect PR and deleting the beta resources?
