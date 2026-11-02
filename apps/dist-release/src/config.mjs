import { readFileSync } from "node:fs";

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

// Legal's proprietary license, byte for byte the LICENSE in coder/docs-engine-dist; npm's form for a non-SPDX license.
export const LICENSE = {
  spdx: "SEE LICENSE IN LICENSE",
  text: readFileSync(new URL("../dist-repo/LICENSE", import.meta.url), "utf8"),
};

// What each tarball may hold besides package.json, README.md and LICENSE, whatever its `files` says.
export const PACKAGE_ALLOW = {
  default: ["dist/"],
  "docs-theme": ["src/index.css", "src/brand.css", "src/color-vision.css", "assets/"],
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
