# @coder/dist-release

This private app packs the `@coder/*` engine packages for the public release repository, `coder/docs-engine-dist`.
It checks each tarball, assembles the release assets, and holds the settings that name the dist repository, the published package list, the asset names and the license.
The license stays unset until Legal decides it, and the release step refuses to run until both its id and its text are set.

## Usage

`node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run: it packs every published package and the kit into `dist-out` and writes `SHA256SUMS`.
`dist-out` must be empty or missing, and `SHA256SUMS` lists exactly the expected assets for the tag.
A dry run stamps every manifest `UNLICENSED` and replaces each `LICENSE` with a notice that the build is not a release.
`--release` does the same but stamps the configured license id into each manifest and writes the configured license text as each `LICENSE`, and it refuses to run until both are set.

The build deletes each published package's `dist/` and rebuilds it without source maps, so a tarball holds only what that build produced.
Each package tarball is repacked with `pnpm pack`, which fixes owners, timestamps and entry order, so rebuilding the same tag reproduces its hash in `SHA256SUMS`.
The kit tarball is still written by the system `tar`, so its hash can differ between builds.

Each package tarball may hold only `package.json`, `README.md`, `LICENSE` and the paths that `PACKAGE_ALLOW` in `src/config.mjs` names for that package, whatever the package's own `files` field says.
TypeScript source files other than declarations fail the pack wherever they are, as do `.map` files, `sourceMappingURL` comments, and entries that are not regular files or directories.
The tarball's own `package.json` is read back and must be private, with every `@coder` dependency a published package pinned to this release's URL and no `workspace:`, `catalog:`, `file:` or `link:` specifier left.
