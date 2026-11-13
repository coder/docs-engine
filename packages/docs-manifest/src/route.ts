import { ARCHIVE_EXTENSIONS } from "./content-types.js";
import { DEV_KEY, LINE_KEY_PREFIX, type Manifest, TAG_KEY_PREFIX } from "./items.js";
import { isUnsafePathSegment, normalizeConfiguredBasePath } from "./path-safety.js";
import {
  DEV_ID,
  isVersionShapedSegment,
  oldFormsServed,
  parseClassicVersionPrefix,
  parseVersionSegment,
  segmentNamesVersion,
  storedVersionSegment,
  versionSegment,
} from "./version-segment.js";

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
  const rawFirstSegment = firstSlash === -1 ? relative.slice(1) : relative.slice(1, firstSlash);
  const firstSegment = decodeSegment(rawFirstSegment);

  const parsed = parseVersionSegment(firstSegment, manifest);
  // Only a version written literally serves; the forwarded path drops the raw segment, so later checks never see it.
  if (parsed && (rawFirstSegment !== firstSegment || isUnsafePathSegment(rawFirstSegment))) {
    return null;
  }
  if (!parsed) {
    if (isVersionShapedSegment(firstSegment)) return null;
    if (!mainlineLine) return null;
    return {
      deployment: mainlineLine.deployment,
      path: `${basePath}${relative}`,
      versionId: mainlineLine.id,
    };
  }

  if (!parsed.canonical && !oldFormsServed(manifest)) return null;
  const { kind, id } = parsed.version;
  if (mainlineLine && kind === "line" && id === mainlineLine.id) {
    const rest = firstSlash === -1 ? "/" : relative.slice(firstSlash);
    return { deployment: mainlineLine.deployment, path: `${basePath}${rest}`, versionId: id };
  }
  const item =
    kind === "line"
      ? manifest.lines.get(id)
      : kind === "tag"
        ? manifest.tags.get(id)
        : manifest.dev;
  if (!item) return null;
  const rest = firstSlash === -1 ? "" : relative.slice(firstSlash);
  return {
    deployment: item.deployment,
    path: `${basePath}/${storedVersionSegment(id, item.layout)}${rest}`,
    versionId: id,
  };
}

/**
 * The canonical pathname, base path included, for a request in one of the
 * classic site's version forms (`@v2.38`, `@release%2F2.38`, `@release/2.38`)
 * for a line the manifest carries; null for any other path. The same
 * fail-closed checks as `resolveRoute` run first, and every remaining segment
 * must be safe, so the result is always a path on this site.
 */
export function classicVersionRedirect(
  pathname: string,
  manifest: Manifest,
  options: { basePath?: string } = {},
): string | null {
  if (pathname.includes("//") || pathname.includes("\\")) return null;
  const basePath = normalizeRouterBasePath(options.basePath);
  const relative = stripBasePath(pathname, basePath);
  if (relative === null) return null;
  const segments = relative.slice(1).split("/");
  const prefix = parseClassicVersionPrefix(segments, manifest);
  if (!prefix) return null;
  const rest = segments.slice(prefix.length);
  if (rest.some(isUnsafePathSegment)) return null;
  return [basePath, versionSegment(prefix.id), ...rest].join("/");
}

export type ObjectPath = { kind: "object"; key: string };

/**
 * From a request path to the archive object that serves it. A directory path
 * serves its index.html, and so does a page path without a trailing slash
 * (the export is built with trailingSlash: true, so `/admin` and `/admin/`
 * are the same page); files, including the extensionless api/search index,
 * map to themselves.
 *
 * The bare page path is served, never redirected to the slash form: the
 * reverse proxy in front of this router (coder.com) strips trailing slashes
 * with its own 308, so a router that added one back would bounce every page
 * request between the two. Vercel's static host, which served the versions
 * before the archive did, answers a bare path directly for the same reason.
 *
 * A page's markdown twin is a file by that rule and needs no case of its own:
 * `/admin/users.md` carries an extension, so it maps to itself, while
 * `/admin/users` is the page's own directory.
 *
 * "Has a dot" is the file test because the sync's slugs never carry one
 * (`slugSegment` in `@coder/docs-transforms` collapses every separator to a
 * dash), with one exception: a version segment (`v2.36`, `@v2.36.4`) always
 * does, and a bare version root is a page, so a terminal segment that starts
 * with the version sigil, or is a `v<major>.<minor>` line segment, is a page
 * regardless of its dots.
 */
export function objectPath(pathname: string): ObjectPath {
  if (pathname.endsWith("/")) return { kind: "object", key: `${pathname.slice(1)}index.html` };
  const segments = pathname.split("/");
  const last = segments[segments.length - 1] ?? "";
  const isSearchIndex = last === "search" && segments[segments.length - 2] === "api";
  const isPage = !isSearchIndex && (isVersionShapedSegment(last) || !last.includes("."));
  if (isPage) return { kind: "object", key: `${pathname.slice(1)}/index.html` };
  return { kind: "object", key: pathname.slice(1) };
}

// Letters and digits with at least one letter, so a classic dotted slug (`esr-2.24-2.29-upgrade`) has none.
const FILE_EXTENSION = /\.[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*$/;

/**
 * Whether a request path could name an archive object, decided without asking
 * the store: no segment starts with a dot, since no exported file or slug
 * does, and the key `objectPath` maps it to has no file extension or one in
 * `ARCHIVE_EXTENSIONS`, the publisher's own type table.
 */
export function couldBeArchiveObject(pathname: string): boolean {
  if (pathname.split("/").some((segment) => segment.startsWith("."))) return false;
  const name = objectPath(pathname).key.split("/").at(-1) ?? "";
  const extension = FILE_EXTENSION.exec(name)?.[0].toLowerCase();
  return extension === undefined || ARCHIVE_EXTENSIONS.has(extension);
}

/** The version id a line, tag or dev item key stands for; null for any other key. */
function versionIdOfKey(key: string): string | null {
  if (key === DEV_KEY) return DEV_ID;
  const prefix = [LINE_KEY_PREFIX, TAG_KEY_PREFIX].find((candidate) => key.startsWith(candidate));
  return prefix ? key.slice(prefix.length).replaceAll("-", ".") : null;
}

/**
 * Whether `pathname` is under a version whose item a reader dropped as
 * malformed (`manifest.degraded`). Other isolates may still serve that version
 * from their last good copy, so a miss there must not be cached.
 */
export function namesDegradedVersion(
  pathname: string,
  manifest: Manifest,
  options: { basePath?: string } = {},
): boolean {
  if (manifest.degraded.size === 0) return false;
  const relative = stripBasePath(pathname, normalizeRouterBasePath(options.basePath));
  if (relative === null) return false;
  const first = decodeSegment(relative.split("/")[1] ?? "");
  return [...manifest.degraded].some((key) => {
    const id = versionIdOfKey(key);
    return id !== null && segmentNamesVersion(first, id);
  });
}
