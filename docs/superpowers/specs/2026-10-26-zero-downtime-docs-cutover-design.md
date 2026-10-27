# Zero-downtime cutover: coder.com/docs moves to the docs engine

Status: lean variant approved; engine implementation in review.
Owner: Nick Vigilante.
Companions: `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` (the archive, the manifest, the router), `docs/superpowers/specs/2026-09-15-beta-docs-banner-design.md` (the `banner` item), coder/coder.com#1149 (the coder.com switch), coder/coder#30698 (PR previews on `coderite.app`, a follow-up to the switch).

## Goal

Move `coder.com/docs` from coder.com's classic renderer to the docs engine without a minute in which `/docs` serves an error, a 404 for a page it served before, or a half-published site.

Every step before the switch is invisible to readers of `/docs`.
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

So one archive cannot serve both paths, and every version has to be built a second time for `/docs`.
The design builds that second copy as a separate site, filled while `/beta-docs` keeps serving.

## Decisions

These are Nick's, recorded here so the design can be checked against them.

1. **Lean variant.**
   Every publish goes to one site at a time, chosen by configuration.
   A checked-in site table names the two sites, and a repository variable, `DOCS_PUBLISH_SITE`, names the active one; unset means `beta`, so merging the engine change publishes exactly as today.
   Nick sets it to `docs` once the `/docs` site's resources exist; from then on the reconciler, the coder/coder triggers, `republish-lines.yml` and `backfill-versions.yml` publish to `/docs` only, and `/beta-docs` is frozen.
   There is no fan-out to both sites and no per-site drift issue.
   `republish-lines.yml` and `backfill-versions.yml` take an optional `site` input that overrides the variable.
2. **Redirect at go-live.**
   coder/coder.com#1149 rewrites `/docs` to the new router and 301s `/beta-docs` to `/docs` in the same deployment.
   There is no separate redirect PR, no "moved" banner, no `noindex` switch for `/beta-docs` and no waiting period before the beta site is retired.
3. **PR previews follow the switch.**
   coder/coder#30698 (PR previews on `coderite.app`) is no longer a prerequisite for #1149.
   Between the switch and #30698, coder/coder's docs preview links, which point at the classic renderer's `coder.com/docs/@<branch>`, stop working.
   We accept that gap publicly so that the full site runs on the engine by the end of October 2026; Ben confirmed on 2026-10-27 that docs previews are not critical right now.
4. **No new router project: `coder-docs` becomes the `/docs` router.**
   The existing `coder-docs` Vercel project is repointed at `apps/router` with `ROUTER_BASE_PATH=/docs`, its own new Global Config and Blob stores, and analytics on; its production domain is `coder-docs.coderite.app`.
   `coder-docs-router` keeps serving `/beta-docs` until go-live and is deleted once #1149's `/beta-docs` 301s are live.
   The end state is two projects: `coder-docs` (production is the router; previews behind Vercel login) and `coder-docs-pr-preview` (public coder/coder PR previews).
5. **Split smoke URL.**
   The publish smoke check requests pages from `DOCS_SMOKE_URL` when it is set and from the site URL otherwise, while sitemap entries are still checked against the site URL; the tag-skip check reads `versions.json` from the site's router URL.
   Both exist because `/docs` has to be published and smoke tested on the router host while `coder.com/docs` is still the classic site.
6. **Concurrency per site.**
   The publish concurrency group includes the site, so a publish of a ref to one site never cancels a publish of the same ref to the other.
7. Search covers only the version being read at launch (no cross-version index).
8. Sitemap and robots, and analytics with the consent manager, block launch.
   Analytics are on for the `/docs` site only.

## Architecture

```text
                           coder.com (Vercel, coder/coder.com)
              ┌──────────────────────────┴───────────────────────────┐
     today: /beta-docs/* rewrite                 after #1149: /docs/* rewrite
     after #1149: 301 to /docs/*                          │
              │                                           │
      coder-docs-router                              coder-docs           (repointed)
      ROUTER_BASE_PATH=/beta-docs                    ROUTER_BASE_PATH=/docs
                                                     DOCS_ANALYTICS=1
          │            │                              │             │
   docs-versions  docs-versions-archive     docs-versions-docs  docs-versions-archive-docs   (new)
   (Global Config) (private Blob)           (Global Config)     (private Blob)
          ▲                                           ▲
          └── site beta: environment docs-publish     └── site docs: environment docs-publish-docs (new)
                          ▲                                       ▲
                          └────────── one of the two ─────────────┘
                     vars.DOCS_PUBLISH_SITE (unset = beta), or a `site` input
                                         ▲
             publish-version.yml ◄── coder/coder push triggers (unchanged), reconcile-versions.yml,
                                     republish-lines.yml, backfill-versions.yml, humans
```

### Reused unchanged

- `apps/docs`: the build already takes `DOCS_BASE_PATH`, `DOCS_SITE_URL` and `DOCS_ANALYTICS` from the environment, and already emits the mainline sitemap and per-version `noindex` from `DOCS_SITE_URL`.
- `apps/router`: one codebase, deployed twice; base path, analytics CSP and redirects already come from per-project environment variables.
- `packages/docs-manifest`: the CLI already reads the store id and token from the environment, so pointing it at a second store is configuration.
- `upload.mjs`, `verify.mjs`, `cleanup.mjs`, `mirror.mjs`, `items.mjs`, `rollback.mjs`, `plan.mjs`, `reconcile.mjs`: each works against whichever store, token and manifest its environment names.
- The coder/coder trigger workflows: they dispatch `publish-version.yml -f ref=<ref>` and keep doing exactly that; the variable decides where it goes.
- The search index: each build indexes its own version, which is the accepted launch behavior.

### New

- A second set of hosted resources: one Global Config store, two Blob stores and one GitHub environment, plus the existing `coder-docs` project repointed as the second router.
- A checked-in site table, `apps/docs/scripts/publish/sites.mjs`, as the one place a site's base path, public URL, router URL, environment and analytics flag live.
- One repository variable, `DOCS_PUBLISH_SITE`, naming the active site.
- A smoke URL separate from the canonical site URL, so the `/docs` site can be smoke tested on its router's own host before coder.com sends any traffic to it.

## `coder-docs` becomes the `/docs` router

One router deployment has one `ROUTER_BASE_PATH`, one manifest connection (`DOCS_VERSIONS_GLOBAL_CONFIG`) and one connected archive store, and its static redirects are compiled against that base path at build time.
`/beta-docs` has to keep serving from `coder-docs-router` while `/docs` is backfilled for hours, so `/docs` needs a second router deployment until the switch.
Rather than create a project, the existing `coder-docs` project takes that role: its root directory moves from `apps/docs` to `apps/router`, its production deployment becomes the `/docs` router on `coder-docs.coderite.app`, and it gets the `docs` site's own Global Config and Blob store connections and `DOCS_ANALYTICS=1`.
`coder-docs` stopped serving the public site when the archive replaced the stitched deployment, and today only builds docs-engine PR previews, so repointing it changes nothing a reader reaches.
Deployment Protection moves to "Standard protection", so the production domain is public and every preview stays behind Vercel login, as on `coder-docs-router`.
Once #1149's `/beta-docs` 301s are live, `coder-docs-router` has nothing left to serve and is deleted, leaving two projects: `coder-docs` (the router in production, protected previews) and `coder-docs-pr-preview` (public coder/coder PR previews).

## Docs-site previews move to GitHub Actions

Today `coder-docs` builds a preview of `apps/docs` for every docs-engine branch through Vercel's git integration.
Once its root directory is `apps/router`, its git builds are router builds, so docs-engine's docs-site previews move off Vercel's git builds to the GitHub Actions workflow `.github/workflows/docs-pr-preview.yml`, which builds them in Actions and deploys them prebuilt to `coder-docs` as protected previews.
That change is being built separately and is not part of this design's engine PR.
It has to merge before `coder-docs`'s root directory changes (step 2 of the sequence), or docs-engine PRs go without docs-site previews in between.

## Per-site configuration

| Setting                        | `beta` site                                        | `docs` site                                                                   | Set in                                     |
| ------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ |
| Site id                        | `beta`                                             | `docs`                                                                        | `sites.mjs`                                |
| `DOCS_BASE_PATH` (build)       | `/beta-docs`                                       | `/docs`                                                                       | `sites.mjs`                                |
| `DOCS_SITE_URL` (build)        | `https://coder.com/beta-docs`                      | `https://coder.com/docs`                                                      | `sites.mjs`                                |
| Router URL (tag-skip check)    | `https://coder-docs-router.coderite.app/beta-docs` | `https://coder-docs.coderite.app/docs`                                        | `sites.mjs`                                |
| Smoke URL                      | the site URL                                       | router URL until the switch, then the site URL                                | `DOCS_SMOKE_URL` environment variable      |
| GitHub environment             | `docs-publish`                                     | `docs-publish-docs`                                                           | `sites.mjs`                                |
| Analytics in the build         | off                                                | on                                                                            | `sites.mjs` (`analytics`)                  |
| Global Config store            | `docs-versions`                                    | `docs-versions-docs`                                                          | environment variable                       |
| Archive Blob store (private)   | `docs-versions-archive`                            | `docs-versions-archive-docs`                                                  | environment secret, project connection     |
| Mirror Blob store (public)     | `docs-versions-mirror`                             | `docs-versions-mirror-docs`                                                   | environment secret                         |
| Vercel project                 | `coder-docs-router` (deleted after go-live)        | `coder-docs`, root directory `apps/router`                                    | Vercel                                     |
| Router production domain       | `coder-docs-router.coderite.app`                   | `coder-docs.coderite.app`                                                     | Vercel                                     |
| `ROUTER_BASE_PATH`             | `/beta-docs`                                       | `/docs`                                                                       | Vercel project environment                 |
| `DOCS_ANALYTICS` on the router | unset                                              | `1`                                                                           | Vercel project environment                 |
| Sitemap                        | emitted by the mainline, not listed anywhere       | emitted by the mainline, listed in coder.com's `robots.txt` by #1149          | build (`DOCS_SITE_URL`), coder.com         |
| Beta banner (`banner` item)    | as today; unreachable after the 301s               | never written, so never shown                                                 | that site's manifest                       |
| Drift tracking issue           | one issue, label `docs-archive-drift`              | the same issue, for whichever site is active                                  | `reconcile-versions.yml`                   |
| Search                         | per version                                        | per version                                                                   | build (unchanged)                          |
| `DOCS_SEMANTIC_SEARCH`         | shared repository variable                         | shared repository variable                                                    | repository variable (unchanged)            |
| `DOCS_UPLOAD_CONCURRENCY`      | shared repository variable (`32` today)            | shared repository variable                                                    | repository variable (unchanged)            |

Why each switch sits where it does:

- Base path, site URL, router URL, environment and analytics are in a checked-in table rather than repository variables, because `build` has no environment and so could only read repository-level values, which are one per repository.
  A table is also reviewable: turning analytics on for `/docs` is a line in a PR that security can sign off on.
- The active site is a repository variable, not a code change, because flipping it is a step of the cutover and flipping it back is a rollback; neither may need a PR.
- The smoke URL is an environment variable on `docs-publish-docs` because it changes once, at the switch, and changing it back is part of the rollback.
  The smoke step refuses a smoke URL whose path is not the site's base path, so a value set on the wrong environment fails the publish instead of smoking the other site.
- Sitemap needs no engine switch.
  Every mainline build emits `<base path>/sitemap.xml` from `DOCS_SITE_URL`, so the `/docs` site gets `https://coder.com/docs/sitemap.xml` as soon as its mainline is published.
  What makes it count is coder.com's `robots.txt` naming it (in #1149) and Search Console being told.
- The banner needs no engine switch either: it is read at runtime from each site's own manifest, and the `docs` manifest never gets a `banner` item.

## Code changes

All in this repository unless named otherwise.
Sizes are rough added-plus-changed lines, tests included.

### 1. The site table (about 150 lines)

`apps/docs/scripts/publish/sites.mjs` exports the two sites as frozen objects with the fields in the table above, the default site (`beta`), and `selectSite`, which picks the `site` input when one is given, the `DOCS_PUBLISH_SITE` variable otherwise, and `beta` when both are empty.
It refuses an unknown site id from either source.
Its CLI prints the chosen site's values in `GITHUB_OUTPUT` form.
It is dependency-free so the secret-free `check` job can run it straight from its sparse checkout.
`sites.test.mjs` checks that ids, environments and base paths are unique, that every base path passes `normalizeConfiguredBasePath` unchanged, that each site URL and router URL is `https` and ends with the site's base path (through `siteOriginFor`, the check #214 adds), and the selection rules.

### 2. `publish-version.yml` publishes to the selected site (about 80 lines changed)

- It gains an optional `site` input on both `workflow_dispatch` and `workflow_call`; the coder/coder triggers keep sending only `ref`.
- `run-name` becomes `Publish <ref> (<site>)`, and the concurrency group becomes `publish-<site>-<ref>`, both from `inputs.site || vars.DOCS_PUBLISH_SITE || 'beta'`.
- `check` runs `sites.mjs` first and exposes `site`, `base_path`, `site_url`, `router_url`, `environment` and `analytics` as job outputs.
  `published.mjs` reads `versions.json` from `router_url`, not `site_url`: before the switch `https://coder.com/docs/versions.json` is the classic site, which would fail open and build every already-published tag again.
- `build` takes `DOCS_BASE_PATH`, `DOCS_SITE_URL` and `DOCS_ANALYTICS` from `needs.check.outputs` instead of the repository variables.
  It still holds no write token and binds no environment; the outputs are non-secret and captured before any content is on disk.
- `publish` binds `environment: ${{ needs.check.outputs.environment }}` and reads its base path and site URL from the same outputs, so `build` and `publish` cannot disagree about them.
- The smoke step requests pages from `vars.DOCS_SMOKE_URL` when set, otherwise from the site URL, and checks sitemap `<loc>` entries against the site URL.
- The previous-mainline dispatch passes `-f site=<site>`, so a mainline move on `/docs` never republishes a line to `/beta-docs`.

`apps/docs/scripts/publish/smoke.mjs` gains a `--serve-url` argument (default: `--site-url`) for the origin it requests, while `--site-url` keeps deciding what a sitemap `<loc>` must start with.
Without that split the router-host smoke would fail every mainline publish, because the sitemap names `https://coder.com/docs/...`, not the router host.

### 3. `reconcile-versions.yml` follows the active site (about 30 lines changed)

- A first job resolves the active site through `sites.mjs`; the existing job binds that site's environment and reads that site's manifest.
- It dispatches `publish-version.yml -f ref=<ref> -f site=<site>`, so a variable flipped mid-run cannot send a dispatch to a site it did not compare.
- Its per-ref dedupe skips a ref with a queued or running `Publish <ref> (<site>)`.
- The deferral while a `republish-lines` or `backfill-versions` run is in flight stays global.
- One tracking issue, as today; its body names the site.

### 4. `republish-lines.yml` and `backfill-versions.yml` (about 40 lines)

Each gains an optional `site` input that overrides the variable, resolved through `sites.mjs` in its first job and passed to every `publish-version.yml` call.
`republish-lines.yml` enumerates from that site's manifest, so its enumerate job binds that site's environment.
The `max_parallel` defaults stay; the Blob rate limit is per store, so `/docs` and `/beta-docs` never compete for it.

### 5. Documentation (about 120 lines)

`apps/docs/README.md` ("GitHub environment docs-publish", "Republish and backfill", "Reconciler", "Serving through coder.com"), `apps/router/README.md` ("Standing it up") and `ARCHITECTURE.md` ("Public docs site") describe the site table, the variable and the setup for the `docs` site.
The publish workflow stops reading the repository variables `DOCS_BASE_PATH` and `DOCS_SITE_URL`; the weekly production header check in `security.yml` keeps reading them, and they are pointed at `/docs` at the switch.

### 6. coder/coder.com#1149 (revised, about 30 lines changed there)

- The `/docs` rewrite destination becomes `https://coder-docs.coderite.app/docs`, not the beta router.
- `/beta-docs` and `/beta-docs/:path*` 301 to `/docs` and `/docs/:path*`, keeping the version prefix and trailing slash, placed after `redirects.json`; the `/beta-docs` rewrites go.
- The `/docs` page CSP carries the analytics origins from `docsContentSecurityPolicy({ analytics: true })` in `@coder/docs-config`, since coder.com's rule replaces the router's header.

Its "Merge order" section is replaced by the sequence below, and its QA section can be run on the preview before merge.

### Dropped from the earlier draft

- The `publish-site.yml` split and the fan-out over `vars.DOCS_SITES`: one site at a time needs neither.
- Per-site drift issues and labels.
- The router's `ROUTER_NOINDEX` switch: `/beta-docs` is a 301 from the switch on, so search engines move to `/docs` on their own.
- The separate `/beta-docs` redirect PR, the seven-day watch before it, and the "moved" banner.
- The weekly header-check matrix over both sites: after the switch there is one public site.

### Engineering estimate

| Work                                                  | Estimate      |
| ----------------------------------------------------- | ------------- |
| Site table, selection and tests                       | 0.5 day       |
| `publish-version.yml` selection and smoke URL split   | 0.75 day      |
| Reconciler, republish and backfill                    | 0.25 day      |
| Documentation                                         | 0.25 day      |
| Review rounds on the engine PR                        | 0.5 day       |
| #1149 revision                                        | 0.25 day      |
| **Engineering total**                                 | **2.5 days**  |

Wall-clock time on top of that: about an hour of admin setup (needs a repository admin), about 50 minutes to publish `main` and the 30 lines to the new site, roughly 8 to 11 hours for the 227 tags at three publishes at a time (each publish takes 8 to 9 minutes today), and half a day of smoke testing.
That fits in a week: merge and set up on day one, backfill overnight, smoke and preview QA on day two, then switch; #30698 follows when its own setup and sign-off are done.

## Admin and setup (Nick, or a repository admin where noted)

Run these once, after the engine PR and the `docs-pr-preview.yml` change have merged and before step 3 of the sequence.
`codercom` is the Vercel team slug; `team_...` stands for its id.
No Vercel project is created: `coder-docs` is reconfigured.

### Vercel: the stores

```sh
export VERCEL_TOKEN=... VERCEL_TEAM_ID=team_...
pnpm --filter @coder/docs-manifest manifest create --slug docs-versions-docs
```

Record the printed id; it is `DOCS_VERSIONS_GLOBAL_CONFIG_ID` for the `docs` site.

In the dashboard (Storage → Create Database → Blob), create `docs-versions-archive-docs` as **private** and `docs-versions-mirror-docs` as **public**.

Connections:

1. Connect `docs-versions-docs` to `coder-docs` with the variable name `DOCS_VERSIONS_GLOBAL_CONFIG`, all environments.
2. Connect `docs-versions-archive-docs` to `coder-docs`, all environments, without a token variable (the router reads through OIDC).
3. Connect both new Blob stores to the holder project `docs-publish-tokens` with token variables ticked, then read them with `vercel env pull` from a directory linked to `docs-publish-tokens`.
   Vercel prefixes a second connection's variable, so expect names such as `DOCS_BLOB_READ_WRITE_TOKEN`; the GitHub secrets below keep the names the workflow reads.

Create a new Vercel access token named `docs-publish-docs` for the manifest writes, so the two sites' write tokens can be revoked separately.

### Vercel: repoint `coder-docs` at the router

In the dashboard for `coder-docs`:

1. Settings → Build and Deployment: Root Directory `apps/router` (it is `apps/docs` today), Framework Preset Next.js, production branch `main`.
2. Settings → Deployment Protection: Vercel Authentication on "Standard protection", so the production domain `coder-docs.coderite.app` is public and every preview stays behind login, as on `coder-docs-router`.
   It is "All deployments" today.
3. Resume the project if it is paused.

Environment variables, from a checkout linked to the project (`vercel link --project coder-docs --scope codercom`).
`vercel env ls --scope codercom` lists what the old `apps/docs` git builds used; remove any of the names below that already exist for that environment first (`vercel env rm <name> <environment> --scope codercom`), and any the router does not read:

```sh
printf '/docs' | vercel env add ROUTER_BASE_PATH production --scope codercom
printf '/docs' | vercel env add ROUTER_BASE_PATH preview --scope codercom
printf '1' | vercel env add DOCS_ANALYTICS production --scope codercom
vercel env add DOCS_GITHUB_TOKEN production --scope codercom   # optional, same read-only token as the beta router
```

Then deploy it to production (`vercel deploy --prod --scope codercom` from the linked checkout, or a push to `main` that touches `apps/router`), and confirm `https://coder-docs.coderite.app/docs/versions.json` answers JSON.

### GitHub: the environment (needs a repository admin)

```sh
gh api -X PUT repos/coder/docs-engine/environments/docs-publish-docs \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true' > env.json
gh api -X POST repos/coder/docs-engine/environments/docs-publish-docs/deployment-branch-policies \
  -f name=main -f type=branch > policy.json
```

No required reviewers: the reconciler dispatches into it unattended, as into `docs-publish`.

Secrets and variables, all environment-scoped:

```sh
gh secret set BLOB_READ_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine          # docs-versions-archive-docs
gh secret set BLOB_READ_WRITE_TOKEN_MIRROR --env docs-publish-docs --repo coder/docs-engine   # docs-versions-mirror-docs
gh secret set DOCS_VERSIONS_WRITE_TOKEN --env docs-publish-docs --repo coder/docs-engine      # the docs-publish-docs Vercel token
gh variable set VERCEL_TEAM_ID --env docs-publish-docs --repo coder/docs-engine --body team_...
gh variable set DOCS_VERSIONS_GLOBAL_CONFIG_ID --env docs-publish-docs --repo coder/docs-engine --body <id from manifest create>
gh variable set DOCS_SMOKE_URL --env docs-publish-docs --repo coder/docs-engine --body https://coder-docs.coderite.app/docs
```

Switching publishing to `/docs` is one repository variable, set at step 3 of the sequence:

```sh
gh variable set DOCS_PUBLISH_SITE --repo coder/docs-engine --body docs
```

The engine PR treats an unset `DOCS_PUBLISH_SITE` as `beta`, so merging it changes nothing until this is set.

### coder.com

No new coder.com environment variable is needed: the router host is a literal in `next.config.js`, per Vercel's rewrite guidance.
Search Console: after the switch, submit `https://coder.com/docs/sitemap.xml` and remove `https://coder.com/docs-sitemap.xml`.

## Cutover sequence

Each step names what readers see and how to undo it.
Nothing a reader of `/docs` can reach changes until step 7.
From step 3 to step 7, `/beta-docs` serves whatever it held at step 3.

0. **Freeze the launch engine.**
   Land every launch-blocking engine change (analytics, redirects, classic anchors, the fixes in flight), and get security's sign-off on the analytics CSP.
   Tags are frozen at their first build, so this gates step 4.
   Readers: nothing.
   Rollback: not applicable.
1. **Merge #214, then the engine PR.**
   With `DOCS_PUBLISH_SITE` unset every publish goes to `beta`, exactly as today.
   Readers: nothing.
   Rollback: revert the PR.
2. **Stand up the `docs` site** (admin setup above): merge the `docs-pr-preview.yml` change first, then create the stores, repoint `coder-docs` at `apps/router` and deploy it.
   Readers: nothing; `coder-docs` serves no public path today.
   Rollback: set `coder-docs`'s root directory back to `apps/docs` and its protection back to "All deployments", and delete the new stores, which nothing public references yet.
3. **Switch publishing to `/docs`**: set `DOCS_PUBLISH_SITE` to `docs`.
   From now on every coder/coder push, reconciler run and manual publish goes to `/docs` only.
   Readers: `/beta-docs` stops picking up new docs changes; `/docs` is unchanged.
   Rollback: delete the variable (`gh variable delete DOCS_PUBLISH_SITE --repo coder/docs-engine`); the reconciler catches `/beta-docs` up within hours.
4. **Fill the `docs` site**: `backfill-versions.yml` with `lines=true`, then with `lines=false`, `tags=true` and `tag_chunk=0`, then with `tag_chunk=1`.
   The `site` input can stay empty, since the variable already names `docs`; pass `site=docs` to make it explicit.
   Order does not matter, since nobody reads this site yet.
   Readers: nothing; the site answers only on its router host.
   Rollback: cancel the runs; the archive and manifest belong to the new site alone.
5. **Smoke test the router host.**
   Run `ROUTER_URL=https://coder-docs.coderite.app/docs node apps/router/scripts/smoke.mjs`.
   Check by hand: the mainline, `/docs/v2.38/`, an older line, a tag, `/docs/@main/`, a classic `@v` form, an `.md` twin, `llms.txt`, `sitemap.xml`, `versions.json`, search and the Osano banner.
   Run `url-parity.mjs --live https://coder-docs.coderite.app/docs --repo ../coder` and get every delta fixed or approved.
   Readers: nothing.
   Rollback: fix and republish; nothing public depends on it.
6. **The switch on a coder.com preview.**
   Revise coder/coder.com#1149 as described above; its Vercel preview rewrites `/docs` to the populated `coder-docs` router.
   Run its QA there: `/docs/install/`, `/docs/code-server/termux`, a classic redirect, `/docs/llms.txt`, `/docs/install.md`, the Osano banner on a page, and `/beta-docs/install/` answering 301 to `/docs/install/`.
   Compare the `/docs` page CSP in DevTools with `docsContentSecurityPolicy({ analytics: true })`, since `headers-check.mjs` cannot get past the preview's Vercel login.
   Readers: nothing.
   Rollback: not applicable.
7. **The switch: merge #1149.**
   On its production deployment `/docs` is the engine and `/beta-docs` 301s to it.
   Then point the smoke check and the header check at the public site:

   ```sh
   gh variable delete DOCS_SMOKE_URL --env docs-publish-docs --repo coder/docs-engine
   gh variable set DOCS_SITE_URL --repo coder/docs-engine --body https://coder.com/docs
   gh variable set DOCS_BASE_PATH --repo coder/docs-engine --body /docs
   ```

   Readers: `/docs` is the new engine, and `/beta-docs` links land on it.
   Rollback: Vercel instant rollback of coder.com to its previous production deployment (seconds), which brings back the classic `/docs` and, while `coder-docs-router` still exists, the beta site at `/beta-docs`; then revert #1149 so the next deploy keeps it; set `DOCS_SMOKE_URL` back to the router URL and the two repository variables back to `/beta-docs`.
   If the rollback lasts more than a day, delete `DOCS_PUBLISH_SITE` too so `/beta-docs` catches up, and set it to `docs` again before retrying.
8. **Retire the beta site** once #1149's `/beta-docs` 301s are live: delete the `coder-docs-router` project, `docs-versions`, both beta Blob stores and the `docs-publish` environment.
   The coder.com 301s stay.
   Readers: nothing; `/beta-docs` already lands on `/docs`.
   Rollback: none once deleted.
   From then on, step 7's rollback restores the classic `/docs` only, and `/beta-docs` fails until the rollback is undone, so delete the beta site once the switch looks healthy, not in the same minute.
9. **Watch**: router logs and runtime errors on `coder-docs`, 404 rates, Search Console coverage, and a live URL-parity run against `https://coder.com/docs`.
   Readers: as step 7.
   Rollback: as step 7.

## Risks

- **`/beta-docs` is frozen from step 3 until the switch.**
  A docs fix merged in that window reaches `/docs` but not `/beta-docs`; keeping steps 3 to 7 to a few days keeps that small, and step 7's rollback says how to unfreeze it.
- **Smoking `/docs` through coder.com before the switch.**
  `https://coder.com/docs/...` is the classic site until step 7, which answers `text/html` 200 for many of the same paths, so a smoke through it would pass falsely or roll back good publishes.
  That is why `DOCS_SMOKE_URL` exists and is removed only at step 7.
- **A flipped variable and in-flight runs.**
  A publish resolves its site once, in `check`, and keeps it; a run started just before the flip finishes on the old site.
  The reconciler passes the site it compared to every dispatch, and its next run compares the new site.
- **Tags freeze with the engine they were built with.**
  A launch blocker that lands after step 4 reaches tags only through `republish-lines.yml` with `tags: true`, which rebuilds every tag (hours).
  Step 0 exists to avoid that.
- **The `/docs` router host is public before the switch.**
  `coder-docs.coderite.app/docs` serves the full site from step 4 on, as `coder-docs-router.coderite.app/beta-docs` does today.
  Its pages' canonical links name `https://coder.com/docs`, so a crawler that finds it is told where the pages belong; nothing links to it.
- **Both routers deploy from the same `apps/router` on every push to `main`.**
  Until `coder-docs-router` is deleted, a router change reaches both projects at once; each keeps its own instant rollback.
- **`coder-docs` changes role.**
  Its git builds become router builds the moment its root directory changes, so docs-site previews for docs-engine PRs depend on the `docs-pr-preview.yml` change having merged first, and a stale `apps/docs` variable left on the project is harmless to the router but misleading; step 2 removes them.
- **coder/coder docs previews are down from the switch until #30698 merges (accepted).**
  The `docs-preview` comment on coder/coder PRs links to `coder.com/docs/@<branch>/...`, which only the classic renderer served; after step 7 those links no longer show the PR's docs.
  Authors check docs changes locally until #30698 lands, which needs its own admin setup and Security sign-off on public previews.
- **coder.com's edge cache after a rollback.**
  coder.com caches proxied docs responses for a minute (`x-vercel-enable-rewrite-caching`); after an instant rollback, readers may see the engine for up to that minute.
- **The coder.com CSP and the router's analytics list must match.**
  coder.com's `/docs` rule replaces the router's header, so a vendor added in one and not the other blocks that vendor's script; the weekly header check covers `/docs` from step 7.

## Open questions

1. Do the stores and environment keep the `-docs` suffix (`docs-versions-docs`, `docs-versions-archive-docs`, `docs-versions-mirror-docs`, `docs-publish-docs`)?
   They outlive the beta site's resources, so neutral names are an option.
2. Does the `docs` site need its own mirror store?
   It is designed in so the two sites share no state (`mirror.mjs` writes one fixed key), but if nothing outside the docs host reads the beta mirror today, the `docs` site could skip the mirror until a consumer needs it; the publish step needs a mirror token either way today.
