export const DRY_RUN_LICENSE = {
  spdx: null,
  text: `This is a dry-run build of the Coder docs engine, not a release.
It is proprietary to Coder Technologies, Inc., all rights reserved, and may not be published or redistributed.
`,
};

export function licenseFor({ release, configured }) {
  if (!release) return DRY_RUN_LICENSE;
  if (!configured.spdx || !configured.text?.trim()) {
    throw new Error(
      "refusing to build a release: set both LICENSE.spdx and LICENSE.text in src/config.mjs",
    );
  }
  return configured;
}
