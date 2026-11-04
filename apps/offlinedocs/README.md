# @coder/offlinedocs

The offline docs app: a Next.js app that consumes the `@coder/*` engine packages end to end and builds a static export.
It renders exactly one version from a local tree or a single ref, which is the offline-export target's shape; the multi-version public site is its own app.

## How it builds

`pnpm build` runs two steps.

1. `scripts/sync-docs.mjs` loads the corpus through a `@coder/docs-sources` provider and materializes it with `@coder/docs-build`'s `syncDocSource` into `content/docs` and `public/`, then `fumadocs-mdx` generates `.source/`.
2. `next build` compiles the synced tree with `coderMdxOptions` (the sanitizer included) and exports the static site to `out/`.

## Choosing the corpus

The sync picks its corpus from the environment, in order.

| Environment | Corpus |
| ----------- | ------------------------------------------------------------------------- |
| `DOCS_ROOT` | A docs tree on disk, for local dev against a coder/coder checkout.         |
| `DOCS_REPO` | A git URL or path, cloned into `.cache/docs-clone` at `DOCS_REF` (`main`). |
| neither     | The committed fixture corpus under `fixtures/docs`, used by CI.            |

```sh
DOCS_ROOT=~/git/coder/coder/docs pnpm build   # the real corpus
pnpm build                                    # the fixture (offline, what CI runs)
```

`DOCS_VERSION` names the version the export renders: `v2.38.1`, `2.38.1`, `v2.38` or `main` (the default).
Anything else fails the sync.
It sets the label and id the export shows; `DOCS_REF` still picks the git ref a `DOCS_REPO` clone loads, so a release build sets both.

```sh
DOCS_VERSION=v2.38.1 DOCS_REF=v2.38.1 DOCS_REPO=https://github.com/coder/coder pnpm build
```

The `DOCS_REPO` path uses an explicit `main` ref for now; it switches to `createGitRefsProviderFromContent` once coder/coder ships `docs/versions.json`.

## Markdown twins and llms.txt

Every page is also served as plain-text Markdown at its own URL with `.md` in place of the trailing slash (`/admin/users.md` for `/admin/users/`, `/index.md` for the home page), with `/llms.txt` listing every page and `/llms-full.txt` inlining all of them; `apps/docs/README.md` describes the shape and the content types, which are the same here.
The routes generate the twins into `llms.mdx/` because no route can match on a file extension, and `build` relocates them afterwards (`../docs/scripts/relocate-twins.mjs`), so the export never carries that directory.

Each page header keeps fumadocs' **Copy Markdown** button and drops its **Open** dropdown (`pageActions: { viewOptions: false }`): every link in that dropdown is to an assistant on the public internet, which an air-gapped install cannot reach.

## Parity

`node scripts/parity-crawl.mjs` compares every exported page's first `<h1>` against production `coder.com/docs` and reports the deltas.
Run it after a real-corpus build.

## Conditional content

The export compiles against the static render context: an OSS reader who sees every premium block with a Premium label and callout, and every experimental block with an Experimental label.
Nothing is hidden in the offline docs; only the in-product docs hide an experiment whose flag the deployment has not enabled.
A page replaces the default Premium callout with `premium_callout` frontmatter (Markdown), and the sync validates `data-feature` flags against the corpus's `experiments.json` when that version has one.
`pnpm --filter @coder/offlinedocs annotations:check` (wired into CI after the build) asserts this contract against `out/`: the fixture page carries one labelled premium block with its callout override and one labelled experimental block, and no page anywhere in the export still carries a raw `data-cond`/`data-feature` marker.
apps/docs asserts the same contract as part of its stitch-parity e2e (`pnpm --filter @coder/docs-site test:e2e`), since that app already rebuilds twice per run.

The export never loads coder.com's consent manager or tag manager, which only the public site may.
`pnpm --filter @coder/offlinedocs analytics:check` (wired into CI after the build) fails if any page in `out/` carries Osano, Google Tag Manager, the consent bootstrap, or the "Cookie preferences" control.

## Content Security Policy

`vercel.json`'s global header rule ships `script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'`.
This app is a Next.js static export, so it has no server to mint a per-request nonce and no way to move the React Server Components flight payload out of inline `<script>` tags; those payload chunks differ per page and per build, so a hash allowlist would need to be regenerated on every content change and every Next upgrade, which is not something a static header file can track.
`'unsafe-inline'` accepts that inline scripts are not blocked by this policy: a sanitizer bypass that injects a `<script>` tag would still execute.
What the rest of the policy still buys: `'self'` on `script-src` rejects any `<script src>` pointing off-origin, so injected remote script loaders are blocked; `object-src 'none'` blocks plugin content embeds; `base-uri 'self'` stops a `<base>` tag from redirecting relative URLs (including script `src`s) to another origin; `form-action 'self'` keeps forms from being redirected to exfiltrate data elsewhere.
The policy has no `default-src`, so `script-src` alone does not restrict other resource types (images, fonts, connect, etc.); each of those still needs its own directive, or its own review, before it can be trusted.
`pnpm --filter @coder/offlinedocs csp:check` (wired into CI after the build) parses every `out/**/*.html`, extracts each `<script>`, and asserts it is covered by the configured `script-src` — an `'unsafe-inline'` grant, a matching `'sha256-...'` hash, or a same-origin `src` — so a future Next.js or fumadocs upgrade that adds a new inline or off-origin script fails the check instead of silently changing what the CSP protects.
apps/docs ships the same CSP shape and runs the same check: `pnpm --filter @coder/docs-site csp:check` calls this app's `scripts/csp-check.mjs` against its own `out/` and `vercel.json` (`node scripts/csp-check.mjs [appDir]` takes the target app directory as an optional argument, defaulting to this app), so both apps stay covered without duplicating the checker.
If Next.js ever exposes a way to move the flight payload out of inline scripts, or the export starts emitting a small, stable set of inline scripts, tighten the policy to `'self'` plus their `'sha256-...'` hashes (the check already accepts a hash-based `script-src`, no code change needed) and drop `'unsafe-inline'`.

Previewing this app through the Coder workspace-app proxy, or on a mobile device, must use the static export (`pnpm build`, then serve the `out/` directory) rather than `pnpm dev`.
Next's Turbopack dev server evaluates every module with `eval()` as part of loading it (confirmed against the pinned Next 16.3.4 by inspecting a served dev chunk), and the proxy's CSP has no `'unsafe-eval'` in `script-src`, so the browser blocks that call and the page never hydrates.
The static export contains no `eval`, and `csp:check` (above) already verifies the export renders correctly under that same CSP.

## Pull request previews

`pnpm build:output` lays a finished export out as a Vercel Build Output API directory (`.vercel/output/`): `out/` becomes `static/`, and `config.json` carries the security headers from `vercel.json`, directory-index resolution and the trailing-slash redirect after a filesystem miss, and the exported 404 page.
`vercel deploy --prebuilt` uploads that directory as-is, so a preview never depends on the Vercel project's build commands.
The CLI still checks that the project's Root Directory exists under the directory it deploys from, so a deploy must run from a directory that has it.

The workflow `.github/workflows/docs-pr-preview.yml` builds one commit of a content repository's `docs/` this way and deploys it as a preview deployment of the `coder-docs` project, behind Vercel login.
`.github/workflows/engine-pr-preview.yml` calls it on every push to a docs-engine pull request that touches the docs site or a package, with coder/coder `main` as the content, and has it comment the URL on that pull request and set a `docs preview` status on its head commit.
Pull requests from forks are skipped.
For those runs the deploy job checks out the pull request's base commit, so the lockfile and Vercel CLI that run beside the token are `main`'s, not the pull request's.
It can also be run by hand from the Actions tab, on the docs-engine branch to preview, with a coder/coder commit SHA.
coder/coder's own pull request previews no longer use it: they build in coder/coder and deploy to the `coder-docs-pr-preview` project.
The workflow has two jobs.
`build` holds no Vercel secret.
It fetches the release schedule with the job's token before the content is checked out, then compiles the content with no token at all, reading the schedule from the file `DOCS_RELEASE_SCHEDULE_FILE` names, and uploads the static export, `out/`, as an artifact.
`deploy` is bound to the `docs-preview` environment, so it waits for a required reviewer, and only it can read `VERCEL_TOKEN`; the environment's `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` variables name the target.
It checks out the engine only, refuses an export holding anything but regular files and directories, writes `config.json` itself with `pnpm build:output` rather than taking one from the artifact, and runs `pnpm exec vercel deploy --prebuilt --target=preview` with the Vercel CLI version pinned in `pnpm-lock.yaml`.
It deploys from a directory holding only `.vercel/output/` and an empty `apps/router/`, the `coder-docs` Root Directory, so no `vercel.json` or source file goes with the upload.
