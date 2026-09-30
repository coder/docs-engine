# Public engine releases on `coder/docs-engine-dist`

## Goal

Anyone can build Coder's docs with this engine without a token, from any commit of `coder/coder`, including a commit that no branch or tag points at.

The same releases serve three consumers:

| Consumer | What it takes | How |
| --- | --- | --- |
| A customer building offline docs from any commit | The builder kit | `DOCS_ROOT=./docs pnpm build` |
| `coder/coder`'s release, which attaches `coder_docs_<version>.tgz` | The builder kit | The same command, in `release.yaml` |
| In-product docs in `coder/coder`'s `site/`, later | The `@coder/*` packages | URL dependencies with lockfile integrity |

The source stays private, and nothing is published to the npm registry.

## Background

- `coder/docs-engine` is private, so its release assets are private too.
- The 2026-09-15 security review (SEC-868) decided on public packages with private source, kept exclusively in GitHub and Vercel, and never on public npm.
- GitHub Packages' npm registry needs a token even for public packages, which would break every `pnpm install` by an outside contributor to `coder/coder`.
- A public repository's GitHub Releases can be downloaded with a plain HTTPS request and no token, and pnpm installs a tarball from a URL.
- The coder org lets members create public repositories, so Nick can create `coder/docs-engine-dist` without an owner.
- Today `coder/coder` builds its own offline docs with a separate Next app (`offlinedocs/`) and attaches `build/coder_docs_<version>.tgz` to each GitHub release (`release.yaml`, "Generate offline docs").

## Design

### 1. The dist repository

`coder/docs-engine-dist` is public and holds only a README, the license for the published artifacts, and GitHub Releases.

- Issues, wiki, projects and discussions are off.
- Immutable releases are on, so a published tag and its assets can never change.
- A tag ruleset blocks deleting or moving tags.
- A branch ruleset on `main` blocks direct pushes; the README changes through pull requests.

No source is ever pushed there.
The publish job only creates releases and uploads assets.

### 2. What a release contains

An engine release `v<major>.<minor>.<patch>` holds:

- One `npm pack` tarball per published package: `coder-docs-config-<version>.tgz`, and the same for `docs-build`, `docs-manifest`, `docs-next`, `docs-sources`, `docs-theme`, `docs-transforms` and `docs-ui`.
- The builder kit, `coder-docs-builder-<version>.tgz`: the `apps/offlinedocs` app with its sync script, config and a `pnpm-lock.yaml`, and with its `@coder/*` dependencies pointing at the package tarballs of the same release.
- `SHA256SUMS`, covering every asset.
- A build provenance attestation for every asset, made with `actions/attest-build-provenance`, so anyone can check an asset with `gh attestation verify <file> --repo coder/docs-engine`.

Engine versions are independent of Coder versions.
The version comes from the tag and is stamped into each `package.json` at pack time; the committed manifests stay at `0.0.0`.

### 3. Dependencies between the packages

A packed package that depends on another `@coder/*` package names it by the absolute URL of the same release's asset, never by a version range.

```json
"@coder/docs-config": "https://github.com/coder/docs-engine-dist/releases/download/v1.0.0/coder-docs-config-1.0.0.tgz"
```

A version range would make pnpm look for `@coder/docs-config` on the npm registry, where it does not exist and where anyone who registered the name could serve their own code.
The pack step rewrites every `workspace:` dependency to its URL, and fails if a packed manifest still names a `@coder/*` package any other way.

### 4. The builder kit

The kit is the whole offline build, with nothing private in it:

```sh
curl -fsSLO https://github.com/coder/docs-engine-dist/releases/download/v1.0.0/coder-docs-builder-1.0.0.tgz
tar -xzf coder-docs-builder-1.0.0.tgz && cd coder-docs-builder
pnpm install --frozen-lockfile
DOCS_ROOT=/path/to/coder/docs DOCS_VERSION=v2.38.1 pnpm build
tar -czf coder_docs_v2.38.1.tgz -C out .
```

- `DOCS_ROOT` is any `docs/` tree on disk, so a commit with no branch or tag works, as does an exported tree with no git history.
- `DOCS_VERSION` sets the version id and label the export shows; today the export always calls itself `main`.
- Third-party packages come from the public npm registry as usual, pinned by the kit's lockfile.
- A kit made from an unmodified engine release builds the same bytes for the same `docs/` tree and `DOCS_VERSION`, apart from files Next stamps with a build id.

### 5. The release workflow

A new `.github/workflows/release-dist.yml` in docs-engine runs when Nick pushes a tag matching `v*` on `main`.

1. **Build** (no secrets): check that the tag is `^v(\d+)\.(\d+)\.(\d+)$` and on `main`, build the packages, pack them with the rewritten dependencies, assemble the kit, and write `SHA256SUMS`.
   It then smoke-tests the kit from the packed files alone: a clean directory, `pnpm install --frozen-lockfile` against a local copy of the assets, and a build of the fixture corpus.
2. **Publish** (environment `docs-dist`, main-only): attest every asset, then create the release on `coder/docs-engine-dist` with the `DIST_RELEASE_TOKEN` secret and upload the assets.
   It fails if the release already exists.

The smoke test in step 1 runs before anything is public, so a kit that cannot install never ships.

### 6. `coder/coder` offline docs

`coder/coder`'s release replaces its "Generate offline docs" step with the builder kit, pinned in one file, for example `docs/.engine-version`.
It writes `build/coder_docs_<version>.tgz`, so the existing publish step attaches it unchanged.
Its `offlinedocs/` app, Makefile targets and CI job are deleted one release later, as DOCS-699 already plans.
Garrett owns `release.yaml`, so this is a pull request for his review.

## Setup Nick does

1. Create `coder/docs-engine-dist` as public, with only a README and the license.
2. Turn off issues, wiki, projects and discussions; turn on immutable releases; add the tag and branch rulesets from section 1.
3. Create a fine-grained token scoped to `coder/docs-engine-dist` only, with Contents read and write, and set it as `DIST_RELEASE_TOKEN` in a new `docs-dist` environment on docs-engine, limited to `main`.
   If the org requires an owner to approve fine-grained tokens, that approval is the one step Nick cannot do alone.
   The GitHub App from the release promotion design can replace the token later.
4. Push the first tag once the workflow is merged.

## Decisions needed

- **License for the public artifacts.** docs-engine's `LICENSE` is proprietary with all rights reserved, and every package is `UNLICENSED`. Public artifacts need terms that let customers install, run and build with them. This needs Legal, and the dist repository's `LICENSE` carries whatever they choose.
- **Security.** Lisa or JD confirm that a GitHub Releases repository fits the SEC-868 decision in place of GitHub Packages, and that publishing the built, readable JavaScript of the engine is acceptable.
- **First version.** `v1.0.0`, or `v0.1.0` until in-product docs depend on it.

## Testing

- Unit tests for the pack step: every `workspace:` dependency becomes the same release's URL, a stray `@coder/*` range fails the run, and the stamped version matches the tag.
- The kit smoke test above, in CI on every pull request that touches the packages or `apps/offlinedocs`, against locally served assets rather than the dist repository.
- A test that `DOCS_VERSION` reaches the export's version id and label.
- After the first release, a manual check from a machine with no GitHub credentials: download, `gh attestation verify`, install, build.

## Out of scope

- The in-product docs integration itself; this design only makes the packages installable.
- Customers who cannot reach the npm registry for third-party packages; the kit's lockfile lets them mirror those with their usual tooling.
- Moving `coder/coder`'s offline docs out of its own release; the tarball stays a `coder/coder` release asset.
