// URLs the docs apps own. A corpus page or asset at one of them would shadow
// the app's own output or fail the archive layout, so the sync refuses it.
// `apps/docs/scripts/reserved-routes.test.mjs` pins these lists against the
// app's route directories and the theme's favicon files.

/** Page routes (and everything under them) that the export writes as files or asset directories. */
export const RESERVED_ROUTES: readonly string[] = ["api/search", "api/search-semantic", "_next"];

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

/** Why a page route may not be used, or null when it may. */
export function reservedRouteReason(route: string): string | null {
  const lower = route.toLowerCase();
  const hit = RESERVED_ROUTES.find((reserved) => underRoute(lower, reserved));
  return hit === undefined ? null : `the route is under /${hit}, which the app writes itself`;
}

/** Why an asset's served path (no leading slash) may not be used, or null when it may. */
export function reservedAssetReason(servedPath: string): string | null {
  const lower = servedPath.toLowerCase();
  const segments = lower.split("/");
  if (segments.includes(RESERVED_STAGING_DIR)) {
    return `a ${RESERVED_STAGING_DIR} directory is the markdown twin staging area`;
  }
  const hit = RESERVED_ROUTES.find((reserved) => underRoute(lower, reserved));
  if (hit !== undefined) return `the path is under /${hit}, which the app writes itself`;
  if (RESERVED_ROOT_FILES.includes(lower)) return "the app or the publisher owns this file name";
  return null;
}
