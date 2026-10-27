# @coder/dist-release

This private app packs the `@coder/*` engine packages for the public release repository, `coder/docs-engine-dist`.
It checks each tarball, assembles the release assets, and holds the settings that name the dist repository, the published package list, the asset names and the license.
The license stays unset until Legal decides it, and the release step refuses to run until both its id and its text are set.

## Usage

`node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run: it packs every published package and the kit into `dist-out` and writes `SHA256SUMS`.
`dist-out` must be empty or missing, and `SHA256SUMS` lists exactly the expected assets for the tag.
A dry run stamps every manifest `UNLICENSED` and replaces each `LICENSE` with a notice that the build is not a release.
`--release` does the same but stamps the configured license id into each manifest and writes the configured license text as each `LICENSE`, and it refuses to run until both are set.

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
