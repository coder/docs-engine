// URLs the docs apps own. A corpus page or asset at one of them would shadow
// the app's own output or fail the archive layout, so the sync refuses it.
// `apps/docs/scripts/reserved-routes.test.mjs` pins these lists against the
// app's route directories and the theme's favicon files.

/** Page routes (and everything under them) that the export writes as files or asset directories. */
export const RESERVED_ROUTES: readonly string[] = [
  "api/search",
  "api/search-semantic",
  "_next",
  // The docs home page prototype (apps/docs/app/home-prototype), while it exists.
  "home-prototype",
];

/** Export-root files the app, the router, or the publisher own. Compared case-insensitively. */
export const RESERVED_ROOT_FILES: readonly string[] = [
  "llms.txt",
  "llms-full.txt",
  "sitemap.xml",
  "404.html",
  "favicon.ico",
  "favicon-light.png",
  "favicon-light.svg",
  "favicon-dark.png",
  "favicon-dark.svg",
  "_redirects.json",
  "_publish.json",
  "_objects.json",
];

/** The directory the markdown-twin routes stage into; relocated before publish. */
export const RESERVED_STAGING_DIR = "llms.mdx";

const underRoute = (path: string, route: string): boolean =>
  path === route || path.startsWith(`${route}/`);

const reservedHit = (lower: string, extra: readonly string[]): string | undefined => {
  const app = RESERVED_ROUTES.find((reserved) => underRoute(lower, reserved));
  if (app !== undefined) return `/${app}, which the app writes itself`;
  const other = extra.map((route) => route.toLowerCase()).find((r) => underRoute(lower, r));
  return other === undefined ? undefined : `/${other}, which another docs source owns`;
};

/**
 * Why a page route may not be used, or null when it may. `extra` adds routes
 * a caller reserves for this sync, such as another source's subtree.
 */
export function reservedRouteReason(route: string, extra: readonly string[] = []): string | null {
  const hit = reservedHit(route.toLowerCase(), extra);
  return hit === undefined ? null : `the route is under ${hit}`;
}

/** Why an asset's served path (no leading slash) may not be used, or null when it may. */
export function reservedAssetReason(
  servedPath: string,
  extra: readonly string[] = [],
): string | null {
  const lower = servedPath.toLowerCase();
  const segments = lower.split("/");
  if (segments.includes(RESERVED_STAGING_DIR)) {
    return `a ${RESERVED_STAGING_DIR} directory is the markdown twin staging area`;
  }
  const hit = reservedHit(lower, extra);
  if (hit !== undefined) return `the path is under ${hit}`;
  if (RESERVED_ROOT_FILES.includes(lower)) return "the app or the publisher owns this file name";
  return null;
}
