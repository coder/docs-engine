# docs-engine threat model

This is the persistent threat model for coder/docs-engine, in the shape the Coder Security team's `threat-model-persistent` and `quick-pr-review-model` skills use.
`.security/boundaries.yaml` is its machine-readable half: the boundaries, invariants, enforcing code, review focus and probes a PR review gates against.
The model is a proposal until `reviewed_by` and `reviewed_on` are set in that file; until then a review against it is advisory.

## 1. Overview

docs-engine renders Coder's documentation.
The content lives in the public `coder/coder` repository under `docs/`; this repository holds no content of its own.
It ships three things:

- The public docs site, served at `coder.com/beta-docs` through a same-origin rewrite on coder.com, so its pages run on the coder.com origin.
- The offline export, a static bundle for air-gapped deployments, and later the in-product docs, rendered inline in the authenticated Coder dashboard with no iframe boundary.
- Compiled `@coder/*` packages, released only as GitHub release assets on the public `coder/docs-engine-dist` repository and never to npm.

Two untrusted inputs drive everything: Markdown and raw HTML from any contributor whose `coder/coder` PR merges, and the git ref named in a publish dispatch.
The repository is private; making it public is an open option, and the model marks what changes if it does.

There is no deployed service with users or sessions of its own.
The runtime is the router plus static files, and the privileged part of the system is the CI pipeline that compiles content and writes the archive, so the pipeline is modelled as runtime.

| Component                | Source                                                                   | Role                                                                                          |
| ------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Sync and sources         | `packages/docs-build`, `packages/docs-sources`                           | Reads a coder/coder tree at a ref, validates it and writes `.md` files and assets             |
| Transforms and sanitizer | `packages/docs-transforms`                                               | Remark/rehype pipeline; `rehypeSanitizeCoderDocs` runs right after `rehype-raw`               |
| UI and Next adapter      | `packages/docs-ui`, `packages/docs-next`                                 | Renders compiled pages, links, media and the search dialogs                                   |
| Config and manifest      | `packages/docs-config`, `packages/docs-manifest`                         | CSP builder, render context, Global Config manifest client, path safety, version redirects    |
| Docs site build          | `apps/docs`, `apps/offlinedocs`                                          | Static export per version; `archive:layout` lays it out as the archive tree                   |
| Publisher                | `apps/docs/scripts/publish/*`, `.github/workflows/publish-version.yml`   | Builds one ref, uploads to the archive, verifies, writes the manifest, mirrors, prunes        |
| Reconciler and fan-out   | `reconcile-versions.yml`, `republish-lines.yml`, `backfill-versions.yml` | Dispatch `publish-version.yml` for missing or stale refs                                      |
| Router                   | `apps/router`                                                            | Route handler serving every version from the private Blob archive, with redirects and headers |
| PR previews              | `.github/workflows/docs-pr-preview.yml`, `apps/offlinedocs`              | Builds a coder/coder PR's docs and deploys a protected Vercel preview                         |
| Public releases          | `apps/dist-release`                                                      | Packs and checks the tarballs released on `coder/docs-engine-dist`                            |

```mermaid
flowchart LR
  C["coder/coder docs/ (untrusted)"] --> B["publish-version.yml build job<br/>no write secret"]
  B -- "content artifact + digest-checked packages" --> P["publish job<br/>docs-publish environment"]
  P -- "Blob write token" --> A[("private Blob archive<br/>versions/id/sha/")]
  P -- "Global Config write token" --> M[("docs-versions manifest")]
  P -- "mirror token" --> MI[("public mirror<br/>versions.json")]
  R["apps/router<br/>OIDC read"] --> A
  R --> M
  CC["coder.com /beta-docs rewrite"] --> R
  U["reader's browser<br/>coder.com origin"] --> CC
```

Effective resources that decide a boundary:

| Workflow or deployment                   | Resource or capability                               | Config and precedence                                                                | Effective value or location                                            | Readers, writers, recipients                                                 | Enforcing control                                                        | Evidence or unknowns                                                                                  |
| ---------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `publish-version.yml` build job          | Archive, mirror and manifest write tokens            | Environment-scoped secrets on `docs-publish`; the build job binds no environment     | Unset in `build`                                                       | `publish` job only                                                           | The build job's first step fails the run if any of the three is readable | `.github/workflows/publish-version.yml#jobs.build.steps[Refuse to run holding a write-scoped secret]` |
| `publish-version.yml` build job          | `github.token` (`contents: read`)                    | Passed only to the release-schedule fetch, which runs before the content checkout    | Present on the runner for checkout; not in the build step's env        | Engine checkout, release-schedule fetch                                      | Step order; `persist-credentials: false` on every checkout               | `publish-version.yml#jobs.build.steps[Fetch the release schedule]`                                    |
| `publish-version.yml` publish job        | Write tokens, `actions: write`                       | `environment: docs-publish`, deployment branch policy restricted to `main`           | Available to every publish step                                        | Upload, verify, manifest write, rollback, mirror, cleanup, mainline dispatch | No content checkout; nothing from the content artifact executed          | `docs-publish` has a branch policy and no required reviewer, by design (hourly unattended runs)       |
| `publish-version.yml` content repository | Which repository is built and published              | Workflow-level `env.CONTENT_REPOSITORY`; no input overrides it                       | `coder/coder`                                                          | Every checkout, `ls-remote`, edit link and release lookup                    | Hard-coded value                                                         | `publish-version.yml#env.CONTENT_REPOSITORY`                                                          |
| coder/coder trigger                      | Dispatching `publish-version.yml`                    | `DOCS_ENGINE_PUBLISH_TOKEN` in coder/coder, fine-grained PAT, Actions write          | Planned; not wired as of this model                                    | Any coder/coder workflow that can read the secret                            | Ref regex in `Validate inputs`; content repository pinned                | Unknown: who can read the secret in coder/coder, and whether it becomes a GitHub App token            |
| `docs-pr-preview.yml`                    | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Environment `docs-preview` in the calling repository                                 | Team-scoped token, same job as the untrusted build                     | Deploy step; build-time code on the same runner                              | Environment required reviewers in the caller (not readable from here)    | Open gap; the workflow has never run                                                                  |
| Router (`coder-docs-router`)             | Archive read, manifest read                          | Store connections on the Vercel project; OIDC for the archive                        | No token variable set by hand                                          | Router functions                                                             | Archive host check, path-safety checks                                   | `apps/router/README.md` "Serving the Blob archive"                                                    |
| Public page CSP                          | `script-src`                                         | Router `SECURITY` map, `apps/docs/vercel.json`, coder.com's `/beta-docs` header rule | `'self' 'unsafe-inline'`; analytics origins only with `DOCS_ANALYTICS` | Every reader                                                                 | `csp:check` at build, weekly `production-headers` job                    | coder.com replaces upstream headers of the same name, so its copy is the one readers get              |

## 2. Trust boundaries and assumptions

### Assets and security objectives

- **The coder.com origin.**
  Script that runs on a docs page runs as coder.com.
  coder.com HTML sets no session cookies, but HubSpot sets `.coder.com` analytics cookies, and the in-product target will put the same pages inside the authenticated dashboard.
  The objective is that no corpus or index text ever executes or injects active markup.
- **Write credentials:** the private archive store's read-write token, the public mirror store's token, the Global Config write token, the team-scoped Vercel deploy token used by previews, and the `actions: write` job tokens of the publish and reconciler jobs.
  Credential values never appear in this model.
- **The archive and the manifest.**
  Integrity and availability of every published version: no prefix deleted while referenced or in use, no manifest entry pointing at content that was not built from `coder/coder` at the named ref.
- **CI integrity:** the packages the publish job executes, Actions caches, workflow logs and annotations.
- **The dist tarballs:** they must contain only the intended compiled output, with no source, source maps, comments or secrets from this private repository, and must never be resolvable from the npm registry.
- **Private source and internal identifiers** while the repository stays private: Vercel team and project ids, store hosts and the Global Config id are not secrets but should not be printed more widely than needed.

### Actors

| Actor and starting authority                                                                  | Asset                             | Capability that must be denied                                                                      | Enforcement and evidence / gap                                                                                                                                        |
| --------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anonymous reader; can request any URL and type any search query                               | coder.com origin, router          | Traversal outside a version's prefix, open redirect off coder.com, unbounded reads, non-GET writes  | Path-safety checks before any store call, redirect allowlists, GET/HEAD only, bounded reads (`router-serving`)                                                        |
| coder/coder docs contributor; any merged PR, including literal raw HTML and file names        | coder.com origin, dashboard DOM   | Script or active markup in a page, a search hit, a twin, a storage key, a heading id                | Sanitizer after `rehype-raw`, `.md`-only sync, inert search renderer, plain-text twins with `nosniff` (`corpus-render`, `search-client-sinks`)                        |
| coder/coder repo writer; can push to `main`, `release/*` and tags                             | Archive content for those refs    | Choosing a repository other than coder/coder, writing outside `versions/<id>/<sha>/`, deleting tags | Pinned content repository, `assertArchivePrefix`, tag prefixes never deleted; content they push is published by design                                                |
| Holder of the publish dispatch token (coder/coder `DOCS_ENGINE_PUBLISH_TOKEN`, Actions write) | Archive, manifest, CI minutes     | Publishing another repository, an arbitrary archive key, or anything but a valid ref                | `Validate inputs` regexes and pinned `CONTENT_REPOSITORY`; can still run any workflow_dispatch in this repo and cancel runs (gap: token scope is repository-wide)     |
| docs-engine repo writer or maintainer                                                         | Everything here                   | Weakening the sanitizer, the build split, or this model without review                              | `main` ruleset: one approval, code-owner review, `build & check` required; CODEOWNERS names the sanitizer files, the workflows and `.security/`                       |
| Fork PR author (only if the repository goes public)                                           | CI, secrets                       | Secrets, write tokens, cache writes in `main` scope                                                 | No `pull_request_target`/`workflow_run`/`issue_comment`; `pull_request` jobs hold read permissions and no secret; fork-PR approval setting not yet verified           |
| Code execution inside the untrusted build job (a corpus-triggered bug in the build toolchain) | Write tokens, publish job, caches | Reaching a write token, influencing what the publish job executes, keys or writes                   | No write secret in the job, digest-checked packages artifact, plan regenerated in `publish`, no `actions/cache`; it can still ship unsanitized HTML in its own output |
| Compromised dependency or action                                                              | Everything that runs it           | Running unreviewed code                                                                             | Actions pinned by SHA, `harden-runner`, pnpm 10 blocks lifecycle scripts, frozen lockfile, OSV-Scanner; a compromised build dependency is equivalent to build RCE     |

What the actors do **not** have: no actor here holds coder.com's deployment, the Vercel dashboard, or GitHub organization admin.
A coder/coder repo writer already decides what the docs say, so publishing their content is not a new capability; the boundary is about where it is published and whether it can execute.

### Boundary crossings

1. **Corpus to HTML (`corpus-render`).**
   Contributor Markdown is parsed with raw HTML kept, reparsed by `rehype-raw`, then cleaned by `rehypeSanitizeCoderDocs` with GitHub's schema plus `<video>`, minus inline `style`, with `user-content-` clobber prefixes on raw `id`/`name`.
   The sync emits only `.md`, so no corpus JSX or expression is ever evaluated; emitting `.mdx` would bypass the sanitizer entirely.
   Markdown twins and `llms*.txt` carry raw corpus HTML on purpose and are safe only as `text/markdown` / `text/plain` with `nosniff`.
   The two `dangerouslySetInnerHTML` uses in shipped code (`apps/docs/app/layout.tsx`, `packages/docs-next/src/display-preferences.tsx`) inject engine-authored constants, not corpus text.
2. **Index text to DOM (`search-client-sinks`).**
   The search index is corpus text; fumadocs' highlighter turns it into Markdown with `html` nodes, and fumadocs' default list item renders those with `rehype-raw`.
   The engine's `SearchResultItem` replaces that renderer in both dialogs and is the only safe path.
3. **Build job to publish job (`publish-build-split`).**
   Authority moves only through the build job's step outputs (sha, kind, id, root, packages digest), recorded before the content checkout, and two artifacts: content (served, never executed) and packages (executed only after the digest matches).
   Everything that decides what the manifest says is recomputed in `publish`.
4. **Publish job to the stores (`archive-lifecycle`).**
   Keys are confined to `versions/<id>/<sha>/`, content types come from the key, the manifest write is last and reversible, and cleanup re-checks a prefix's markers immediately before each delete.
5. **Reader to router to private archive (`router-serving`).**
   The router holds an OIDC read credential to a private store and serves it publicly, so the boundary is path confinement, header correctness per object type, and strict, bounded parsing of the one control object the build writes (`_redirects.json`).
6. **Router headers to coder.com (`csp-and-headers`).**
   coder.com's header rules replace the router's for the same header names, so the policy readers get is coder.com's copy; a weekly job compares them.
7. **Callers to workflows (`workflow-triggers-and-tokens`).**
   Dispatch tokens, the reconciler and coder/coder's planned callers can start workflows with inputs; inputs are validated in an env-quoted first step.
8. **Repository to the public dist repo (`dist-release`).**
   Only checked tarballs leave; nothing reaches the npm registry.

### Established controls

The control, where it lives and the test that pins it are recorded per boundary in `boundaries.yaml` under `enforced_by` and `tests`.
The most load-bearing:

| Invariant                                                                  | Enforced by                                                                                         | Pinned by                                                                                                               |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Sanitizer allowlist runs right after `rehype-raw`                          | `packages/docs-transforms/src/mdx-plugins/rehype-sanitize-coder-docs.ts`, `mdx-config.ts`           | `rehype-sanitize-coder-docs.test.ts`                                                                                    |
| Only `.md` is synced                                                       | `packages/docs-build/src/sync.ts`                                                                   | `packages/docs-build/src/sync.test.ts`                                                                                  |
| Unsafe link schemes never render as a live `href`                          | `packages/docs-ui/src/mdx.tsx` (`hasUnsafeScheme`, `createDocsLink`)                                | `packages/docs-ui/src/mdx.test.tsx`                                                                                     |
| Search hits are never parsed as raw HTML                                   | `packages/docs-next/src/search-markdown.tsx`, wired in `search-dialog.tsx` and `hybrid-search.tsx`  | `search-markdown.test.tsx`, `search-dialog.test.tsx`, `hybrid-search.test.tsx`, `packages/docs-next/test/search-xss.ts` |
| Build job holds no write secret                                            | `publish-version.yml` build job's first step                                                        | Runs on every publish; fails the run                                                                                    |
| Publish executes only digest-matched packages                              | `publish-version.yml` "Build the workspace packages" and "Check the restored packages..."           | Runs on every publish                                                                                                   |
| Archive keys confined to `versions/<id>/<sha>`                             | `apps/docs/scripts/publish/upload.mjs` (`assertArchivePrefix`)                                      | `upload.test.mjs`, `cleanup.test.mjs`                                                                                   |
| Content type recomputed from the key, never read from the build's index    | `upload.mjs` (`uploadOptionsFor`), `archive-layout-helpers.mjs` (`contentTypeFor`)                  | `upload.test.mjs` "a tampered contentType in the publish index never reaches the uploaded object"                       |
| Cleanup re-reads the upload marker before every delete                     | `apps/docs/scripts/publish/cleanup.mjs` (`keepReason` inside the retried delete)                    | `cleanup.test.mjs` "a delete retried after a 429 re-checks the prefix first" and the re-upload race tests               |
| Bounded reads of build-written store objects                               | `packages/docs-manifest/src/bounded-read.ts`, used by `apps/router/lib/archive.ts` and `upload.mjs` | `apps/router/lib/version-redirects.test.ts`, `packages/docs-manifest/src/version-redirects.test.ts`                     |
| Router path and redirect host checks                                       | `packages/docs-manifest/src/path-safety.ts`, `version-redirects.ts`, `apps/router/lib/redirects.ts` | `path-safety.test.ts`, `apps/router/lib/redirects.test.ts`, `versioned-redirects.test.ts`, `archive.test.ts`            |
| Per-key CSP, SVG sandbox in any case                                       | `apps/router/lib/archive.ts` (`SECURITY`, `securityHeadersFor`)                                     | `archive.test.ts`, `apps/router/lib/vercel-config.test.ts`, `apps/router/scripts/headers-check.test.ts`                 |
| Every inline script is accounted for in the CSP                            | `apps/offlinedocs/scripts/csp-check.mjs` (`csp:check` in both apps)                                 | `csp-check.test.mjs`, `csp-check-helpers.test.mjs`                                                                      |
| Dist tarballs hold only allowed, comment-free, map-free, secret-free files | `apps/dist-release/src/contents.mjs`, `manifest.mjs`, `secrets.mjs`, `config.mjs`                   | `contents.test.mjs`, `manifest.test.mjs`, `secrets.test.mjs`, `pack.test.mjs`                                           |

### Platform settings (read 2026-10-21)

- The repository is private, forking allowed, default branch `main`.
- The `main` ruleset (created 2026-09-10, active) blocks deletion and force-push and requires a PR with one approval, code-owner review and the `build & check` check; stale-review dismissal and last-push approval are off.
- Environments: `docs-publish` has a custom deployment branch policy and no required reviewer; `docs-release` has a branch policy and required reviewers; `docs-dist` has no protection rule; `docs-preview` does not exist here, because a `workflow_call` binds the caller's environment.
- Actions: all actions allowed, SHA pinning not required by policy (every workflow pins anyway).
- Organization rulesets and organization Actions policy were not readable with the token used; they are unresolved, not absent.

### Assumptions and unknowns

- **Unreviewed.**
  No human has signed off this model; `reviewed_by` is null and any gate against it is advisory.
- coder/coder applies its own review to `docs/` changes, but a merged docs PR is treated here as attacker-authored; nothing in this model relies on that review.
- Build-time code execution from corpus content has not been found, but the split assumes it, and a compromised build dependency is equivalent.
- The two-job split protects secrets, not content: a compromised build job can ship an unsanitized `index.html` in its own version's prefix, and only the CSP and the version-prefix confinement limit that.
- Whether the coder/coder trigger token will be a fine-grained PAT or a GitHub App token, and which coder/coder workflows can read it, is outside this repository.
- The router's `/releases.json` can use an installation token of a GitHub App that needs no repository permission (`DOCS_GITHUB_APP_*`) in place of a personal token; until it is configured, it falls back to `DOCS_GITHUB_TOKEN`, whose owner and scope are not readable from this repository.
- Whether the `docs-preview` environment in coder/coder will have required reviewers and self-review prevention is outside this repository.
- coder.com's header rules for `/beta-docs` are outside this repository and are trusted to keep restating the policy; the weekly check is the detector.
- If the repository goes public: fork-PR workflow approval, Vercel fork protection, revoking `DOCS_ENGINE_READ_TOKEN`, and the SARIF upload on fork PRs need checking before the switch.

## 3. Attack surface and attacker stories

Every row is a hypothesis unless marked otherwise.
Rows marked fixed record the failure and the control that now stands against it; rows marked open are known gaps.

| Priority | Scenario and capability gain                                                                                                                                                                      | Prerequisites                                                  | Impact                                                         | Existing controls                                                                                         | Mitigation                                                                                  | Evidence                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| High     | Contributor's raw HTML or a crafted entity sequence survives to a sink that parses HTML (page body, search hit, new component) and runs script on coder.com                                       | Merged coder/coder docs PR; a sink that bypasses the sanitizer | Script on coder.com; critical once in-product                  | Sanitizer, `.md`-only sync, inert search renderer, `csp:check`                                            | Keep every render path on the sanitizer or plain text; test the rendered DOM, not the index | Search regression confirmed and fixed (#237); live versions need a republish       |
| High     | Build-time code reaches a write token (repository-scoped secret added by mistake, or a secret passed to a build step)                                                                             | Build RCE plus a configuration mistake                         | Archive or manifest overwrite for every version                | Build job's write-secret guard; environment-scoped secrets                                                | Keep the guard first; never pass a secret to a step after the content checkout              | `publish-version.yml#jobs.build`                                                   |
| High     | Build-time code tampers with what `publish` executes or decides (packages `dist/`, `plan.json`, cache entries, `_objects.json`)                                                                   | Build RCE                                                      | Code execution with write tokens                               | Digest check on packages, plan regenerated, no `actions/cache`, `_objects.json` written only by `publish` | Reject build-supplied `_`-prefixed root objects other than `_redirects.json` (open, low)    | Cache path fixed (#235)                                                            |
| Medium   | PR preview: build-time code on the preview runner persists into the deploy step (`$GITHUB_ENV`, `$GITHUB_PATH`, `.npmrc`, a planted `node_modules/vercel`) and takes the team-scoped Vercel token | Malicious coder/coder PR, preview approved by a reviewer       | Team-wide Vercel credential, reaching the router project       | Environment reviewer in the caller                                                                        | Split build and deploy jobs; project-scoped or OIDC credential; lockfile-pinned CLI (open)  | `docs-pr-preview.yml` has never run                                                |
| Medium   | Dispatch-token holder publishes non-coder/coder content or arbitrary refs                                                                                                                         | Read access to the coder/coder secret                          | Attacker docs under coder.com/beta-docs                        | `CONTENT_REPOSITORY` pinned; ref regexes; tag-exists check                                                | Mint the dispatch credential from a GitHub App in a branch-restricted environment           | Fixed for the repository input (#227); token still repository-wide Actions write   |
| Medium   | Cleanup deletes a prefix that is being re-uploaded or still referenced                                                                                                                            | Race between listing and delete, or an empty manifest read     | Version outage until republish                                 | Markers re-read inside the retried delete; empty manifest never authorizes deletes; tags never deleted    | Keep the re-read adjacent to the delete                                                     | Fixed (#236); one window remains between the re-read and the store acting          |
| Low      | Corpus fence meta (`tab-group`/`tab`) writes arbitrary `localStorage` / `sessionStorage` keys, including the theme key, blanking the site persistently for a reader                               | Merged docs PR                                                 | Persistent client-side defacement; medium in-product           | Coder tabs namespace their keys as `coder-docs-tab:`                                                      | Turn off fumadocs' code-tab plugin; allowlist stored values on read (open)                  | `packages/docs-transforms/src/mdx-config.ts`                                       |
| Low      | Artifact-derived paths printed at column 0 in the publish job form workflow commands (`::add-mask::`, `::stop-commands::`, fake `::error`)                                                        | A newline in a corpus file name, or build RCE                  | Log and annotation integrity only; outputs are unaffected      | None today                                                                                                | Validate artifact paths, strip control characters and prefix printed lines (open)           | `apps/docs/scripts/publish/*.mjs`                                                  |
| Low      | Oversized `_redirects.json` or `_objects.json` makes the router or publisher read large objects repeatedly                                                                                        | Build RCE or a huge redirects file                             | Cost and latency                                               | Size checked before and while reading; rejection cached for ten minutes; upload refuses oversized file    | Keep every build-written object behind `readBlobTextWithLimit`                              | Fixed (#228); `verify.mjs` reads its four objects unbounded inside the publish job |
| Low      | Open redirect or redirect loop through a version's own rules                                                                                                                                      | A redirects rule merged in coder/coder                         | Phishing hop from coder.com, or a 308 self-loop                | External allowlist (`https://github.com/coder/`, `https://coder.com/`), segment patterns, three-hop limit | Exclude `/beta-docs` self-targets from the coder.com allowlist (open)                       | `packages/docs-manifest/src/version-redirects.ts`                                  |
| Low      | Remote `img`/`video` in corpus content reports a reader's address to a third-party host                                                                                                           | Merged docs PR                                                 | Reader IP and timing disclosure                                | None; accepted                                                                                            | Name a `default-src` (hardening path in `ARCHITECTURE.md`)                                  | CSP has no `default-src`                                                           |
| Low      | Corpus-authored heading ids without the `user-content-` prefix collide with framework globals (`__next_f`)                                                                                        | Merged docs PR                                                 | Broken hydration on that page                                  | Raw-HTML ids are prefixed; Markdown heading ids are not                                                   | Drop author-chosen heading ids or prefix them (open)                                        | fumadocs `customId`                                                                |
| Low      | Build-time denial of service (quadratic scans, deep nesting, oversized includes, reserved route names)                                                                                            | Merged docs PR                                                 | A version fails to publish; the previous publish keeps serving | Per-file and total size caps in `read-tree.ts`; failed build changes nothing live                         | Linear-time scanners, nesting caps, include budget (open)                                   | `packages/docs-transforms/src/transform.ts`, `packages/docs-build/src/includes.ts` |
| Low      | Dist tarball leaks source, a source map, a comment or a secret                                                                                                                                    | A packaging regression                                         | Private source or secret on a public repository                | `PACKAGE_ALLOW`, map and comment checks, gitleaks on the unpacked tarball, private manifests              | Keep `.svg` in mind: gitleaks' built-in config skips it                                     | `apps/dist-release/README.md`                                                      |

## 4. Severity calibration

- **Critical:** script on the authenticated Coder dashboard origin from corpus content (in-product target); a write token readable by a job that compiles untrusted content when that job is reachable by anyone outside the maintainers (for example, from a fork PR).
- **High:** script on coder.com from corpus or search-index text; a write token readable by the build job; anything that lets the publish job execute or trust build-chosen code, keys or manifest values; deleting or overwriting referenced archive prefixes; publishing content from a repository other than coder/coder; a dist tarball that leaks a secret.
  Counterexample: a coder/coder repo writer publishing misleading prose at their own ref is the design, not a finding.
- **Medium:** a team-scoped deploy credential reachable from an approved preview build; open redirect from coder.com to an arbitrary host; a CSP or header regression that removes a second line without a working first-line bypass; persistent client-side defacement once in-product; dist tarball leaking private source without secrets.
  An open redirect that only reaches the allowlisted Coder hosts is low.
- **Low:** log or annotation injection that cannot change outputs or secrets; reader IP disclosure through remote media; storage-key writes that only affect the reader's own view on the public site; build-time denial of service where the previous version keeps serving; cost amplification from oversized objects.
- **Out of scope:** coder.com's own deployment and headers beyond the comparison check, Vercel and GitHub platform internals, and coder/coder's trigger-side configuration, except where this repository's workflows trust it.

Prerequisites move a scenario between levels: anything that requires build-time code execution is one level lower until a corpus-reachable execution path is shown, except where the configuration itself hands the capability to that code (a secret in the build job's env is high on its own).
Confidence and missing evidence are recorded separately from impact; an unverified path stays a hypothesis at its impact level.

Repository: coder/docs-engine
Version: 843d38f7fa7cb16a6a0b4dd38817a16d001ad48a
