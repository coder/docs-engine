/**
 * Strip the router's base path from a pathname for matching purposes, the
 * same rule `resolveRoute` applies internally: an exact match becomes `/`, a
 * `<basePath>/...` pathname loses the prefix, and anything else (including no
 * base path configured) returns the pathname unchanged when `basePath` is
 * empty, or `null` when the pathname does not belong under a configured one.
 */
export function stripRouterBasePath(pathname: string, basePath: string): string | null {
  if (basePath === "") return pathname;
  if (pathname === basePath) return "/";
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

export type RouterOwnRoute = "versions" | "releases" | "favicon" | "feedback";

/**
 * Whether a base-path-relative pathname (from `stripRouterBasePath`) names one
 * of the router's own routes rather than a version's content: `/versions.json`
 * or `/releases.json` (with or without a stray trailing slash) or
 * `/favicon.ico` (any case), or `/api/feedback`.
 */
export function routerOwnRoute(relative: string | null): RouterOwnRoute | null {
  if (relative === null) return null;
  if (relative === "/versions.json" || relative === "/versions.json/") return "versions";
  if (relative === "/releases.json" || relative === "/releases.json/") return "releases";
  if (relative.toLowerCase() === "/favicon.ico") return "favicon";
  if (relative === "/api/feedback" || relative === "/api/feedback/") return "feedback";
  return null;
}
