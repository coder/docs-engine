import type { CSSProperties } from "react";

const LIGHT_FILE = "screenshot-bg-light.webp";
const DARK_FILE = "screenshot-bg-dark.webp";

/** Inline-style shape for the two `.doc-image-frame` backdrop overrides. */
export interface ScreenshotBackdropStyle extends CSSProperties {
  "--docs-screenshot-backdrop": string;
  "--docs-screenshot-backdrop-dark": string;
}

/**
 * The `.doc-image-frame` backdrop overrides for a site served under
 * `basePath`.
 *
 * `packages/docs-theme/src/brand.css` falls back to a root-relative
 * `url("/brand/screenshot-bg-light.webp")` (and a `-dark` variant), which
 * 404s once the site is served under a base path: the same problem
 * `coderFaviconIconsFor` solves for the favicon metadata, and the same fix.
 * Pass the same normalized base path the app's `next.config` uses (`""` for
 * a root site).
 */
export function screenshotBackdropStyle(basePath: string): ScreenshotBackdropStyle {
  const at = (file: string) => `url("${basePath}/brand/${file}")`;
  return {
    "--docs-screenshot-backdrop": at(LIGHT_FILE),
    "--docs-screenshot-backdrop-dark": at(DARK_FILE),
  };
}
