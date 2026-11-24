# @coder/dist-release

This private app packs the `@coder/*` engine packages and the offline-docs builder kit for the public GitHub Releases on this repository, `coder/docs-engine`.
It checks each tarball, assembles the release assets, and holds the settings that name the release repository, the published package list, the asset names and the license.
The license is Coder's proprietary license agreement as Legal approved it: its text is this repository's root `LICENSE`, and each release manifest says `SEE LICENSE IN LICENSE`.
The release step still refuses to run if either is unset.

A consumer, such as `offlinedocs/` in `coder/coder`, pins each package in its `package.json` to a release asset's URL:

```json
"@coder/docs-config": "https://github.com/coder/docs-engine/releases/download/v0.1.0/coder-docs-config-0.1.0.tgz"
```

## Usage

`node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run: it packs every published package and the kit into `dist-out` and writes `SHA256SUMS`.
`dist-out` must be empty or missing, and `SHA256SUMS` lists exactly the expected assets for the tag.
A dry run stamps every manifest `UNLICENSED` and replaces each `LICENSE` with a notice that the build is not a release.
`--release` does the same but stamps the configured license id into each manifest and writes the configured license text as each `LICENSE`.

The build deletes each published package's `dist/` in this checkout and rebuilds it without source maps or comments, so a tarball holds only what that build produced; rebuild with maps afterwards if you need them, and don't run it under `pnpm dev`.
The tests never touch `packages/*/dist`: they pack throwaway workspaces under the system temporary directory.
Each package tarball is repacked with `pnpm pack`, which fixes owners, timestamps and entry order, and the dependency fields are sorted, so rebuilding the same tag with the same Node, pnpm and gzip reproduces its hash in `SHA256SUMS`.
Bytes such as gzip's OS field differ between toolchains, so the release workflow's runner is the only builder whose hashes count.
The kit tarball is still written by the system `tar`, so its hash can differ between builds.

Each package tarball may hold only `package.json`, `README.md`, `LICENSE` and the paths that `PACKAGE_ALLOW` in `src/config.mjs` names for that package, whatever the package's own `files` field says.
TypeScript source files other than declarations fail the pack wherever they are, as do `.map` files, `sourceMappingURL` comments, and entries that are not regular files or directories.
Any comment left in a shipped `.js`, `.mjs`, `.cjs` or `.d.ts` file fails the pack too; the files are parsed, so `//` inside a string is not a comment.
Each finished tarball is unpacked and scanned with [gitleaks](https://github.com/gitleaks/gitleaks) 8.19 or later (CI pins 8.30.1), and any finding fails the pack; findings name the rule, file and line, never the matched text.
A missing `gitleaks` on `PATH` fails the pack too.
For a local dry run only, `--allow-missing-gitleaks` skips the scan instead and prints `secret scan skipped`; it is refused with `--release` or when `CI` is set.
The scan uses gitleaks' built-in rules through an explicit config and ignore path, so `GITLEAKS_CONFIG`, `GITLEAKS_CONFIG_TOML` and a `.gitleaksignore` in the working directory don't change it, and a `.gitleaksignore` in the scanned directory fails it.
Inline `gitleaks:allow` markers are ignored, and an exit status other than 0 or gitleaks' leak status fails the pack with gitleaks' own error.
The built-in config skips image, font and archive extensions, including `.svg`, so a secret in a shipped `.svg` (such as `docs-theme`'s `assets/favicons/*.svg`) is not found; dropping that path allowlist would mean vendoring the whole default config.
The package READMEs ship as written, because they are written for consumers.
The tarball's own `package.json` is read back and must be private, with this release's version and license, every `@coder` dependency a published package pinned to this release's URL, and every other dependency a plain registry range or tag.
A `workspace:`, `catalog:`, `file:`, `link:` or `npm:` specifier, a git or GitHub spec, a URL, a path (including one that starts with `.`) or a `.tgz`, `.tar` or `.tar.gz` file fails the pack.

## Release runbook

The release workflow is `.github/workflows/release-dist.yml`.
It runs only when a `vMAJOR.MINOR.PATCH` tag on `main` is pushed to `coder/docs-engine`, never on a branch or a pull request.
It builds packages only, never an offline export.
The workflow grants no permissions by default.
Its build job has no secrets and only `contents: read`.
Its publish job runs in the `docs-dist` environment, which deploys only from `v*` tags, and is the only job with `contents: write`, which it uses through its own `GITHUB_TOKEN` to create the release; it also holds `id-token: write` and `attestations: write` to attest each asset.
The publish job runs no repository code: it checks the downloaded asset set and `SHA256SUMS`, attests every asset, and creates the release with `gh release create --verify-tag`, so it never creates a tag.

### Before the first release

Repository settings change only through `coder/github-org-terraform`.

1. `coder/docs-engine` is public.
   Release assets of a private repository can't be downloaded anonymously, so no tag is cut before then.
2. Immutable releases are on for `coder/docs-engine`, set in `coder/github-org-terraform` as they were for the old dist repository.
3. The `docs-dist` environment deploys only from `v*` tags.
4. A tag ruleset lets only repository admins create `v*` tags, and nobody can move or delete one.
   The workflow runs from the tagged commit, so its own check that the tag is on `main` only guards against mistakes; the environment and the rulesets are the boundary.
5. The license is set: `LICENSE` in `apps/dist-release/src/config.mjs` reads the repository's root `LICENSE`, the agreement Legal approved, and stamps `SEE LICENSE IN LICENSE` into each manifest.
   The release build fails if any tarball's `LICENSE` differs from that text.

### Cut a release

Push the tag from `main`:

```sh
git fetch origin main
git tag v0.1.0 origin/main && git push origin v0.1.0
```

Never reuse a tag.
If a release fails after the tag exists, fix forward and publish the next version.
If `gh release create` fails partway, it leaves a draft release; a repository admin deletes that draft before the workflow is re-run.

### Check a release

After the workflow finishes, check the release from a machine with no GitHub credentials.
Use a scratch directory, and a `coder/coder` checkout for the docs.
The kit needs a POSIX shell, because its `prebuild` step uses shell tests, and pnpm 10.33.2.
Newer pnpm switches to 10.33.2 automatically through the kit's `packageManager` field, or enable it with `corepack enable`.
On macOS, use `shasum -a 256 -c SHA256SUMS --ignore-missing` in place of `sha256sum`.

```sh
base=https://github.com/coder/docs-engine/releases/download/v0.1.0
for f in SHA256SUMS coder-docs-builder-0.1.0.tgz coder-docs-config-0.1.0.tgz; do
  curl -fsSLO "$base/$f"
done
sha256sum -c SHA256SUMS --ignore-missing
tar -xzf coder-docs-builder-0.1.0.tgz && cd coder-docs-builder
pnpm install --frozen-lockfile
DOCS_ROOT=<coder/coder>/docs DOCS_VERSION=v2.37.3 pnpm build
```

`DOCS_ROOT` is any `docs/` tree on disk, so a commit with no branch or tag works.
Third-party packages come from the public npm registry, pinned by the kit's lockfile.

Then verify the attestation:

```sh
gh attestation verify coder-docs-builder-0.1.0.tgz --repo coder/docs-engine
```

### A bad release

Releases are immutable, so a bad release is superseded and never edited.
Supersede a vulnerable release with a fixed one and a GitHub Security Advisory naming the affected and fixed versions, then bump the pins in `coder/coder`.
For something that must not be downloadable, rotate any secret first, then a repository admin deletes the release.
Its tag is never reused.
The workflow never deletes or edits a release.
