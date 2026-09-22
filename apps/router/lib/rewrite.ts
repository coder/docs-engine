import { type Manifest, type RouteTarget, resolveRoute } from "@coder/docs-manifest";

export interface RewritePlan {
  destination: URL;
  /** Request headers to send upstream, allow-listed plus the bypass header. */
  headers: Headers;
}

const FORWARDED = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "if-none-match",
  "if-modified-since",
  "range",
  "user-agent",
]);

/**
 * Only an allow-list of request headers travels to the version deployment.
 * Cookies (the router's own Vercel Authentication session), authorization,
 * and `x-*` headers stay behind; the deployment serves static files and needs
 * none of them. Next propagates its own RSC headers on rewrites by itself.
 */
export function forwardedRequestHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (FORWARDED.has(name.toLowerCase())) headers.set(name, value);
  }
  return headers;
}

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

export type RouterOwnRoute = "versions" | "favicon";

/**
 * Whether a base-path-relative pathname (from `stripRouterBasePath`) names one
 * of the router's own routes rather than a version's content: `/versions.json`
 * (with or without a stray trailing slash) or `/favicon.ico` (any case). The
 * proxy rewrites these back to the root-mounted handlers before routing, and
 * the archive route handler recognises them for the same reason, so the two
 * cannot disagree about what belongs to the router itself.
 */
export function routerOwnRoute(relative: string | null): RouterOwnRoute | null {
  if (relative === null) return null;
  if (relative === "/versions.json" || relative === "/versions.json/") return "versions";
  if (relative.toLowerCase() === "/favicon.ico") return "favicon";
  return null;
}

export function planRewrite(
  url: URL,
  manifest: Manifest,
  options: { basePath?: string; bypassSecret?: string; target?: RouteTarget | null },
): RewritePlan | null {
  // Callers that already resolved the route (`proxy.ts`, to branch on the
  // archive deployment before calling this) pass it in as `target` so this
  // function does not re-run `resolveRoute` on the same request; callers that
  // have not resolved it yet simply omit the option.
  const target =
    options.target !== undefined
      ? options.target
      : resolveRoute(url.pathname, manifest, { basePath: options.basePath });
  if (!target) return null;
  const destination = new URL(target.path, target.deployment);
  // `resolveRoute` already rejects `//`- and `\`-carrying pathnames, but this
  // origin check is the load-bearing guard against an open proxy and bypass
  // secret exfiltration: nothing this function does may ever hand back a
  // destination that isn't the manifest's own deployment origin, regardless of
  // how `target.path` was produced.
  if (destination.origin !== new URL(target.deployment).origin) return null;
  destination.search = url.search;
  const headers = new Headers();
  if (options.bypassSecret) headers.set("x-vercel-protection-bypass", options.bypassSecret);
  return { destination, headers };
}
