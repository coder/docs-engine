# @coder/dist-release

This private app packs the `@coder/*` engine packages for the public release repository, `coder/docs-engine-dist`.
It checks each tarball, assembles the release assets, and holds the settings that name the dist repository, the published package list, the asset names and the license.
The license stays unset until Legal decides it, and the release step refuses to run while it is unset.
