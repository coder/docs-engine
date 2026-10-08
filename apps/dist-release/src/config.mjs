export const DIST_REPO = "coder/docs-engine-dist";

export const PUBLISHED_PACKAGES = [
  "docs-build",
  "docs-config",
  "docs-manifest",
  "docs-next",
  "docs-sources",
  "docs-theme",
  "docs-transforms",
  "docs-ui",
];

// Set from Legal's decision; --release refuses to run while spdx is null.
export const LICENSE = { spdx: null, text: null };

export const KIT_NAME = "coder-docs-builder";

export const releaseBaseUrl = (version) =>
  `https://github.com/${DIST_REPO}/releases/download/v${version}/`;

export const packageTarballName = (pkg, version) => `coder-${pkg}-${version}.tgz`;

export const kitTarballName = (version) => `${KIT_NAME}-${version}.tgz`;
