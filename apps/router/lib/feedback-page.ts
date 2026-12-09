import { type Manifest, couldBeArchiveObject, resolveRoute } from "@coder/docs-manifest";
import { isVersionShapedSegment, versionUrlPrefix } from "@coder/docs-manifest/version-segment";
import { type Getter, isArchiveDeployment, serveArchive } from "./archive";
import type { ObjectIndex } from "./object-index";

/** Whether the exported page for a version and path exists; a store failure rejects. */
export type PageLookup = (input: {
  manifest: Manifest;
  version: string;
  path: string;
  signal: AbortSignal;
}) => Promise<boolean>;

const HTML_TYPE = /^text\/html\b/i;

/** One store read through the router's own page mapping and read path, with no body fetched. */
export function createPageLookup(deps: {
  get: () => Getter;
  basePath: string;
  /** The keys each version holds; a key it does not list is a miss with no store read. */
  objectIndex?: ObjectIndex;
}): PageLookup {
  return async ({ manifest, version, path, signal }) => {
    // Only a directory path maps to a page's index.html; `/404/` is the export's not-found page, `_` segments its build output.
    if (!path.endsWith("/") || path === "/404/") return false;
    if (path.split("/").some((segment) => segment.startsWith("_"))) return false;
    // The mainline's export also holds copies of itself under version segments, which no page key names.
    if (isVersionShapedSegment(path.split("/")[1] ?? "")) return false;
    const requested = `${deps.basePath}/${versionUrlPrefix(version)}${path}`;
    const target = resolveRoute(requested, manifest, { basePath: deps.basePath });
    if (!target || !isArchiveDeployment(target.deployment)) return false;
    if (!couldBeArchiveObject(target.path)) return false;
    const probe = new Request("https://router.invalid/", { method: "HEAD", signal });
    const found = await serveArchive(target, probe, {
      get: deps.get(),
      ...(deps.objectIndex
        ? { objectIndex: { keys: deps.objectIndex, basePath: deps.basePath } }
        : {}),
    });
    return found?.status === 200 && HTML_TYPE.test(found.headers.get("content-type") ?? "");
  };
}
