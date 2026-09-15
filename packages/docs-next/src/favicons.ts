import type { Metadata } from "next";

/**
 * The Coder docs favicon wiring, as a Next Metadata `icons` value:
 *
 *   export const metadata: Metadata = { icons: coderFaviconIcons };
 *
 * The icon files ship in `@coder/docs-theme` under `assets/favicons/`; copy
 * them into the app's `public/` so they serve from the site root, the same
 * convention as the theme's `/brand` backdrop images.
 *
 * The light icon serves dark browser chrome and the dark icon serves light
 * chrome (each `media` query names the scheme the OTHER variant would vanish
 * against), with svg primary and png as the `alternate icon` fallback.
 */
/**
 * Build the favicon `icons` value for a site served under `basePath`.
 *
 * Next applies `basePath` to routes and to `_next/` assets but not to
 * metadata icon URLs, so a site at `/beta-docs` would otherwise ask the host
 * for `/favicon-light.svg` at its root. Pass the same normalized base path the
 * app's `next.config` uses (`""` for a root site).
 */
export function coderFaviconIconsFor(basePath: string): NonNullable<Metadata["icons"]> {
  const at = (file: string) => `${basePath}/${file}`;
  return {
    icon: [
      {
        url: at("favicon-light.svg"),
        type: "image/svg+xml",
        media: "(prefers-color-scheme: dark)",
      },
      {
        url: at("favicon-dark.svg"),
        type: "image/svg+xml",
        media: "(prefers-color-scheme: light)",
      },
    ],
    other: [
      {
        rel: "alternate icon",
        url: at("favicon-light.png"),
        type: "image/png",
        media: "(prefers-color-scheme: dark)",
      },
      {
        rel: "alternate icon",
        url: at("favicon-dark.png"),
        type: "image/png",
        media: "(prefers-color-scheme: light)",
      },
    ],
  };
}

/** The root-site wiring, for apps served without a base path. */
export const coderFaviconIcons: NonNullable<Metadata["icons"]> = coderFaviconIconsFor("");
