# Public engine releases on `coder/docs-engine-dist`

> Superseded for where releases go: once `coder/docs-engine` is public, releases are GitHub Releases on it, published with the release job's own `GITHUB_TOKEN`, not a GitHub App.
> The packing checks below still apply; `apps/dist-release/README.md` has the current runbook.

## Goal

Anyone can build Coder's docs with this engine without a token, from any commit of `coder/coder`, including a commit that no branch or tag points at.

The same releases serve three consumers:

| Consumer                                                            | What it takes           | How                                     |
| ------------------------------------------------------------------- | ----------------------- | --------------------------------------- |
| A customer building offline docs from any commit                    | The builder kit         | `DOCS_ROOT=./docs pnpm build`           |
| `coder/coder`'s release, which attaches `coder_docs_<version>.tgz` | The builder kit         | The same command, in `release.yaml`     |
| In-product docs in `coder/coder`'s `site/`, later                   | The `@coder/*` packages | URL dependencies with lockfile integrity |

The source stays private, and nothing is published to the npm registry.

## Background

- `coder/docs-engine` is private, so its release assets are private too.
- The 2026-09-15 security review decided on public packages with private source, kept exclusively in GitHub and Vercel, and never on public npm.
- GitHub Packages' npm registry needs a token even for public packages, which would break every `pnpm install` by an outside contributor to `coder/coder`.
- A public repository's GitHub Releases can be downloaded with a plain HTTPS request and no token, and pnpm installs a tarball from a URL.
- Security signed off on this design, with the requirements recorded in [Security requirements](#security-requirements).
- Today `coder/coder` builds its own offline docs with a separate Next app (`offlinedocs/`) and attaches `build/coder_docs_<version>.tgz` to each GitHub release (`release.yaml`, "Generate offline docs").

## Design

### 1. The dist repository

`coder/docs-engine-dist` is public and holds only a README, `CODEOWNERS`, the license for the published artifacts, and GitHub Releases.
No source is ever pushed there.

Already configured:

- Issues, wiki, projects, discussions and Actions are off; publishing runs in docs-engine.
- Immutable releases are on, so a published release's tag and assets can never change.
- The **Tag immutability** ruleset blocks moving, deleting and force-pushing any tag, with no bypass actors, including admins and the publishing app.
- The **main** ruleset blocks deleting and force-pushing `main`, and requires a pull request with one approval and code-owner review; maintainers may bypass through a pull request only.

Still to configure:

- The **Tag creation** ruleset restricts creating tags, with the publishing app as its only bypass actor, so only the app can publish a release.
  It is a separate ruleset because a bypass actor bypasses every rule in its ruleset, and the app must never be able to move or delete a tag.
- `CODEOWNERS` names an individual owner until a docs team handle exists.
- Secret scanning and push protection.

The README says the repository holds built releases for building Coder's documentation, that the engine is not a general-purpose docs framework and is not supported for other uses, and how a bad release is handled (section 7).

### 2. What a release contains

An engine release `v<major>.<minor>.<patch>` holds:

- One `npm pack` tarball per published package: `coder-docs-config-<version>.tgz`, and the same for `docs-build`, `docs-manifest`, `docs-next`, `docs-sources`, `docs-theme`, `docs-transforms` and `docs-ui`.
- The builder kit, `coder-docs-builder-<version>.tgz`: the `apps/offlinedocs` app with its sync script, config and a `pnpm-lock.yaml`, and with its `@coder/*` dependencies pointing at the package tarballs of the same release.
- `SHA256SUMS`, covering every asset.

Engine versions follow semantic versioning and are independent of Coder versions.
The first release is `v0.1.0`: the packages' exports were shaped for this monorepo and will change for in-product docs, so the engine stays on `0.x` until in-product docs ship on it and its exports have held still.
The version comes from the tag and is stamped into each `package.json` at pack time, with the license from section 8; the committed manifests stay at `0.0.0`.

### 3. Dependencies between the packages

A packed package that depends on another `@coder/*` package names it by the absolute URL of the same release's asset, never by a version range.

```json
"@coder/docs-config": "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-config-0.1.0.tgz"
```

A version range would make pnpm look for `@coder/docs-config` on the npm registry, where it does not exist.
The `@coder` npm scope belongs to Coder, so no outsider can register the name, but anything later published under it, by mistake or from a compromised account, would be installed in place of the release.
The pack step rewrites every `workspace:` dependency to its URL, and the release fails if any `@coder/docs-*` dependency in a packed manifest is not a URL of the same release.

Every consumer, `coder/coder` included, pins each URL to a fixed release tag, never `latest`, and commits the `pnpm-lock.yaml` that records each tarball's integrity hash.

### 4. What may be published

Releases are public and immutable, so the build checks every tarball before anything is uploaded.

- The release build turns off `sourceMap` and `declarationMap`, and the release fails if any tarball contains a `.map` file.
- gitleaks scans the unpacked contents of every tarball, and the release fails on any finding.
- Each tarball's file list must match an allowlist of paths per package (`dist/`, the package's own assets, `package.json`, `README.md`, `LICENSE`), so a stray file cannot ride along.

### 5. The builder kit

The kit is the whole offline build, with nothing private in it:

```sh
curl -fsSLO https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-builder-0.1.0.tgz
tar -xzf coder-docs-builder-0.1.0.tgz && cd coder-docs-builder
pnpm install --frozen-lockfile
DOCS_ROOT=/path/to/coder/docs DOCS_VERSION=v2.38.1 pnpm build
tar -czf coder_docs_v2.38.1.tgz -C out .
```

- `DOCS_ROOT` is any `docs/` tree on disk, so a commit with no branch or tag works, as does an exported tree with no git history.
- `DOCS_VERSION` sets the version id and label the export shows; today the export always calls itself `main`.
- Third-party packages come from the public npm registry as usual, pinned by the kit's lockfile.
- A kit made from an unmodified engine release builds the same bytes for the same `docs/` tree and `DOCS_VERSION`, apart from files Next stamps with a build id.

### 6. The release workflow

A new `.github/workflows/release-dist.yml` in docs-engine runs when Nick pushes a tag matching `v*` on `main`.

1. **Build** (no secrets): check that the tag is `^v(\d+)\.(\d+)\.(\d+)$` and on `main`, build the packages without source maps, pack them with the rewritten dependencies, assemble the kit, and write `SHA256SUMS`.
   It runs the checks from section 4, then smoke-tests the kit from the packed files alone: a clean directory, `pnpm install --frozen-lockfile` against a local copy of the assets, and a build of the fixture corpus.
2. **Publish** (environment `docs-dist`, limited to `main`): attest every asset with `actions/attest-build-provenance`, mint a short-lived token with `actions/create-github-app-token` from the publishing app, then create the release on `coder/docs-engine-dist` and upload the assets.
   It fails if the release already exists.

The publishing credential is a GitHub App installed only on `coder/docs-engine-dist`, with Contents read and write, whose private key lives only in the `docs-dist` environment.
No person uploads releases and no long-lived token exists.
The publish job only creates releases and uploads assets; a test fails if the workflow calls any delete or edit endpoint.

Attestations are made in docs-engine, where the build runs, because an attestation made in the dist repository would only prove the repackaging step.
Attestations from a private repository can only be verified with read access to docs-engine.
`coder/coder`'s release job verifies them with `gh attestation verify --repo coder/docs-engine`, using a short-lived token from a read-only GitHub App installed only on docs-engine.
That job runs only on `workflow_dispatch` by maintainers, never on a pull request, so the token is never exposed to a workflow a fork can influence.
Outside contributors rely on the lockfile's integrity hash and the immutable releases instead.

### 7. A bad release

Releases cannot be changed, so a bad release is superseded, not edited.

- **A vulnerability in the code:** publish a fixed release, bump the pins in `coder/coder` and any other consumer, and publish a GitHub Security Advisory on `docs-engine-dist` naming the affected and fixed versions.
  The release is not deleted, because that would break every build pinned to it without protecting anyone better than the pin bump.
- **Content that must not be downloadable,** such as a leaked secret or malicious code: rotate any secret first, then a repository admin deletes the release so its URL returns 404 and builds pinned to it fail, and a fixed release follows.
  The tag stays, so that version can never be republished with different bytes.

Only repository admins delete releases.

### 8. The license

The published artifacts carry the license Legal chooses; the private repository's own `LICENSE` is unchanged.
The pack step stamps it into each package's `license` field and `LICENSE` file from one setting, and the dist repository carries the same `LICENSE`.
The first release waits for Legal's decision; nothing else does.

### 9. `coder/coder` offline docs

`coder/coder`'s release replaces its "Generate offline docs" step with the builder kit, pinned in one file, for example `docs/.engine-version`.
It writes `build/coder_docs_<version>.tgz`, so the existing publish step attaches it unchanged.
Its `offlinedocs/` app, Makefile targets and CI job are deleted one release later, as already planned.
Garrett owns `release.yaml`, so this is a pull request for his review.

## Security requirements

From Security's review, each met by the section shown:

| Requirement                                                                       | Section |
| --------------------------------------------------------------------------------- | ------- |
| Attestations made where the build runs, verified only in a trusted release job    | 6       |
| Consumers pin a fixed tag and commit the lockfile's integrity hashes              | 3       |
| Every `@coder/docs-*` dependency is a release URL, checked in CI                  | 3       |
| A short-lived credential from an app installed only on the dist repository        | 6       |
| Immutable releases, rulesets, only the publisher creates tags, no other writers   | 1       |
| `CODEOWNERS`, secret scanning, unneeded features off                              | 1       |
| No `.map` files and no secret-scanner findings in any tarball                     | 4       |
| A named owner, a documented fix path, and a README saying what the repo is for    | 1, 7    |
| A license settled before the first release                                        | 8       |

## Setup Nick does

Done: the repository, its features, immutable releases, and the **Tag immutability** and **main** rulesets.

1. Create the publishing GitHub App (Contents read and write, installed only on `coder/docs-engine-dist`) and the read-only verifying app (installed only on docs-engine); both need an org owner or app manager.
2. Add the **Tag creation** ruleset with the publishing app as its bypass actor, and turn on secret scanning and push protection.
3. Create the `docs-dist` environment on docs-engine, limited to `main`, holding the publishing app's id and private key.
4. Merge `CODEOWNERS`, the README and, once Legal decides, `LICENSE` into the dist repository.
5. Push the `v0.1.0` tag once the workflow is merged.

## Testing

- Unit tests for the pack step: every `workspace:` dependency becomes the same release's URL, a stray `@coder/docs-*` range fails the run, and the stamped version and license match the tag and the setting.
- Tests that the section 4 checks fail on a tarball with a `.map` file, a planted fake secret, and a file outside the allowlist.
- A test that `release-dist.yml` calls no delete or edit endpoint.
- The kit smoke test, in CI on every pull request that touches the packages or `apps/offlinedocs`, against locally served assets rather than the dist repository.
- A test that `DOCS_VERSION` reaches the export's version id and label.
- After `v0.1.0`, a manual check from a machine with no GitHub credentials: download, check `SHA256SUMS`, install, build; and from a machine with docs-engine access, `gh attestation verify`.

## Out of scope

- The in-product docs integration itself; this design only makes the packages installable.
- Customers who cannot reach the npm registry for third-party packages; the kit's lockfile lets them mirror those with their usual tooling.
- Moving `coder/coder`'s offline docs out of its own release; the tarball stays a `coder/coder` release asset.
