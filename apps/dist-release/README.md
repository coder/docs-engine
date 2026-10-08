# @coder/dist-release

This private app packs the `@coder/*` engine packages for the public release repository, `coder/docs-engine-dist`.
It checks each tarball, assembles the release assets, and holds the settings that name the dist repository, the published package list, the asset names and the license.
The license stays unset until Legal decides it, and the release step refuses to run while it is unset.

## Usage

`node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run: it packs every published package into `dist-out` and writes `SHA256SUMS`.
`--release` does the same but also requires the license to be set.
