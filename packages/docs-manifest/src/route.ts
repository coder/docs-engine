import type { Manifest } from "./items.js";
import { normalizeConfiguredBasePath } from "./path-safety.js";

export const VERSION_SIGIL = "@";

export interface RouteTarget {
  /** The https origin of the version deployment to proxy to. */
  deployment: string;
  /** The path to request on that deployment, base path included. */
  path: string;
  /** The version id that matched: a line, a tag, or `main`. */
  versionId: string;
}

/**
 * Validate the router's base path (for example `/beta-docs`). The rule itself
 * lives in `path-safety.js`, shared with the request-path check and with the
 * single-version build's `DOCS_BASE_PATH`, so the three cannot drift.
 */
export function normalizeRouterBasePath(basePath: string | undefined): string {
  return normalizeConfiguredBasePath(basePath, "router base path");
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

/** The directory a version's per-page markdown twins are served under. */
export const MARKDOWN_DIR_SEGMENT = "llms.mdx";

/**
 * From a request path to the archive object that serves it. A directory path
 * serves its index.html; a page path without a trailing slash redirects to
 * the directory form (the export is built with trailingSlash: true); files,
 * including the extensionless api/search index, map to themselves.
 *
 * Anything under a version's `llms.mdx/` directory is a file too, extension or
 * not: those are the per-page markdown twins, and no index.html exists
 * anywhere beneath that directory for a redirect to land on.
 */
export function objectPath(pathname: string): ObjectPath {
  if (pathname.endsWith("/")) return { kind: "object", key: `${pathname.slice(1)}index.html` };
  const segments = pathname.split("/");
  const last = segments[segments.length - 1] ?? "";
  const isSearchIndex = last === "search" && segments[segments.length - 2] === "api";
  const isMarkdownTwin = segments.slice(0, -1).includes(MARKDOWN_DIR_SEGMENT);
  const isPage = !last.includes(".") && !isSearchIndex && !isMarkdownTwin;
  if (isPage) return { kind: "redirect", location: `${pathname}/` };
  return { kind: "object", key: pathname.slice(1) };
}
