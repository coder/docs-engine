import type { Manifest } from "./items.js";

export const VERSION_SIGIL = "@";

export interface RouteTarget {
  /** The https origin of the version deployment to proxy to. */
  deployment: string;
  /** The path to request on that deployment, base path included. */
  path: string;
  /** The version id that matched: a line, a tag, or `main`. */
  versionId: string;
}

// A segment that is exactly `.`/`..`, or that percent-encodes a dot, slash, or
// backslash. The base path is stripped from incoming pathnames and joined back
// onto the path forwarded to a version deployment, so such a segment could
// address something other than the subtree it is supposed to prefix once a
// downstream object-store gateway percent-decodes it and resolves the dot
// segments. This is the same rule the router applies to a request path: what
// the router refuses to accept from a reader must not arrive through
// configuration instead.
const RELATIVE_SEGMENT = /^\.\.?$/;
const ENCODED_TRAVERSAL = /%2e|%2f|%5c/i;

function isTraversalSegment(segment: string): boolean {
  return RELATIVE_SEGMENT.test(segment) || ENCODED_TRAVERSAL.test(segment);
}

/**
 * Validate the router's base path (for example `/beta-docs`): empty, or a
 * leading slash followed by non-empty, non-traversing segments with no
 * trailing slash, query, or fragment. Throws on anything else so a misconfigured
 * deployment fails at startup instead of routing every request to null.
 */
export function normalizeRouterBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath === "") return "";
  if (!basePath.startsWith("/")) throw new Error(`router base path needs a leading slash: ${basePath}`);
  if (/[?#]/.test(basePath)) throw new Error(`router base path cannot carry a query or fragment: ${basePath}`);
  const trimmed = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  const segments = trimmed.slice(1).split("/");
  if (segments.some((segment) => segment === "")) {
    throw new Error(`router base path has an empty segment: ${basePath}`);
  }
  if (segments.some(isTraversalSegment)) {
    throw new Error(`router base path has a traversal segment: ${basePath}`);
  }
  return trimmed;
}

function stripBasePath(pathname: string, basePath: string): string | null {
  if (basePath === "") return pathname;
  if (pathname === basePath) return "/";
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

/**
 * Decode a path segment, falling back to the raw segment when it isn't valid
 * percent-encoding. An undecodable segment cannot be a percent-encoded
 * `VERSION_SIGIL`, so the fallback lets a path like `/50%off/index.html`
 * fall through to the no-`@`-prefix (mainline) rule instead of resolving to
 * `null` outright.
 */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function resolveRoute(
  pathname: string,
  manifest: Manifest,
  options: { basePath?: string } = {},
): RouteTarget | null {
  // A `//`-prefixed (protocol-relative) or backslash-carrying pathname resolves
  // against a different origin when later joined with a deployment origin via
  // `new URL(path, deployment)`. Reject it here, before base-path stripping,
  // so no caller can accidentally forward one downstream.
  if (pathname.includes("//") || pathname.includes("\\")) return null;

  const basePath = normalizeRouterBasePath(options.basePath);
  const relative = stripBasePath(pathname, basePath);
  if (relative === null) return null;

  const mainlineLine = manifest.mainline ? manifest.lines.get(manifest.mainline) : undefined;

  const firstSlash = relative.indexOf("/", 1);
  const firstSegment = decodeSegment(firstSlash === -1 ? relative.slice(1) : relative.slice(1, firstSlash));

  if (!firstSegment.startsWith(VERSION_SIGIL)) {
    if (!mainlineLine) return null;
    return { deployment: mainlineLine.deployment, path: `${basePath}${relative}`, versionId: mainlineLine.id };
  }

  const id = firstSegment.slice(VERSION_SIGIL.length);
  if (id === "") return null;
  const rest = firstSlash === -1 ? "/" : relative.slice(firstSlash);

  if (mainlineLine && id === mainlineLine.id) {
    return { deployment: mainlineLine.deployment, path: `${basePath}${rest}`, versionId: id };
  }
  const line = manifest.lines.get(id);
  if (line) return { deployment: line.deployment, path: `${basePath}${relative}`, versionId: id };
  const tag = manifest.tags.get(id);
  if (tag) return { deployment: tag.deployment, path: `${basePath}${relative}`, versionId: id };
  if (manifest.dev && id === manifest.dev.id) {
    return { deployment: manifest.dev.deployment, path: `${basePath}${relative}`, versionId: id };
  }
  return null;
}

export type ObjectPath = { kind: "object"; key: string } | { kind: "redirect"; location: string };

/**
 * From a request path to the archive object that serves it. A directory path
 * serves its index.html; a page path without a trailing slash redirects to
 * the directory form (the export is built with trailingSlash: true); files,
 * including the extensionless api/search index, map to themselves.
 */
export function objectPath(pathname: string): ObjectPath {
  if (pathname.endsWith("/")) return { kind: "object", key: `${pathname.slice(1)}index.html` };
  const segments = pathname.split("/");
  const last = segments[segments.length - 1] ?? "";
  const isSearchIndex = last === "search" && segments[segments.length - 2] === "api";
  if (!last.includes(".") && !isSearchIndex) return { kind: "redirect", location: `${pathname}/` };
  return { kind: "object", key: pathname.slice(1) };
}
