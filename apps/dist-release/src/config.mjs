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

// Set both from Legal's decision; --release refuses to run until they are.
export const LICENSE = { spdx: null, text: null };

// What each tarball may hold besides package.json, README.md and LICENSE, whatever its `files` says.
export const PACKAGE_ALLOW = {
  default: ["dist/"],
  "docs-theme": ["src/index.css", "src/brand.css", "assets/"],
};

export const KIT_NAME = "coder-docs-builder";

export const releaseTag = (version) => `v${version}`;

export const releaseBaseUrl = (version) =>
  `https://github.com/${DIST_REPO}/releases/download/${releaseTag(version)}/`;

export const packageTarballName = (pkg, version) => `coder-${pkg}-${version}.tgz`;

export const kitTarballName = (version) => `${KIT_NAME}-${version}.tgz`;

export const releaseTarballNames = (version) => [
  ...PUBLISHED_PACKAGES.map((pkg) => packageTarballName(pkg, version)),
  kitTarballName(version),
];
