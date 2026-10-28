import { hasUnsafePathSegment, isVersionShapedSegment, versionSegment } from "@coder/docs-manifest";
import { stripRouterBasePath } from "./paths";
import type { RedirectTarget } from "./redirects";

const firstSegment = (path: string) => path.split("/")[1] ?? "";
const MAX_HOPS = 3;
const PERMANENT = new Set([301, 308]);

/**
 * Where unversioned on-site redirects send `rest`, a page path inside a
 * version with the version prefix removed, as the same page path under that
 * version's canonical prefix (base path included, fragment kept). Chained
 * rules are followed for up to `MAX_HOPS`, and the chain is temporary when
 * any rule in it is. Null when no rule matches, when a rule is written for a
 * version prefix or leaves the docs, or when the chain does not settle.
 */
export function versionedRedirectPath(
  match: (path: string) => RedirectTarget | null,
  basePath: string,
  versionId: string,
  rest: string,
): RedirectTarget | null {
  if (rest.includes("//") || hasUnsafePathSegment(rest)) return null;
  let moved = rest;
  let fragment = "";
  const statuses: number[] = [];
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (firstSegment(moved) === "" || isVersionShapedSegment(firstSegment(moved))) break;
    const next = match(`${basePath}${moved}`);
    if (next === null) break;
    if (hop === MAX_HOPS) return null;
    const { location } = next;
    if (!location.startsWith("/") || location.startsWith("//")) return null;
    const [path = "", hash] = location.split("#");
    const stripped = stripRouterBasePath(path, basePath);
    if (stripped === null || isVersionShapedSegment(firstSegment(stripped))) return null;
    moved = stripped;
    if (hash !== undefined) fragment = `#${hash}`;
    statuses.push(next.status);
  }
  const [first] = statuses;
  if (first === undefined) return null;
  const root = `${basePath}/${versionSegment(versionId)}`;
  return {
    location: `${root}${moved === "/" ? "" : moved}${fragment}`,
    status: statuses.find((status) => !PERMANENT.has(status)) ?? first,
  };
}
