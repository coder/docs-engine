import { hasUnsafePathSegment, isVersionShapedSegment, versionSegment } from "@coder/docs-manifest";
import { stripRouterBasePath } from "./paths";

const firstSegment = (path: string) => path.split("/")[1] ?? "";

/**
 * Where an unversioned on-site redirect sends `rest`, a page path inside a
 * version with the version prefix removed, as the same page path under that
 * version's canonical prefix (base path included, fragment kept). Null when no
 * such rule matches: a rule written for a version prefix, or one that leaves
 * the docs, never applies here.
 */
export function versionedRedirectPath(
  match: (path: string) => string | null,
  basePath: string,
  versionId: string,
  rest: string,
): string | null {
  if (rest.includes("//") || rest.includes("\\") || hasUnsafePathSegment(rest)) return null;
  if (firstSegment(rest) === "" || isVersionShapedSegment(firstSegment(rest))) return null;
  const destination = match(`${basePath}${rest}`);
  if (destination === null || !destination.startsWith("/") || destination.startsWith("//")) {
    return null;
  }
  const moved = stripRouterBasePath(destination, basePath);
  if (moved === null || isVersionShapedSegment(firstSegment(moved))) return null;
  return `${basePath}/${versionSegment(versionId)}${moved === "/" ? "" : moved}`;
}
