import type { DocsSource } from "@coder/docs-next";
import { versionBaseUrl } from "@coder/docs-next";
import { loader } from "fumadocs-core/source";
import { docsV0, docsV1, docsV2, docsV3, docsV4, docsV5 } from "@/.source/server";
import { versions } from "./versions";

// One Fumadocs source per version, each loaded with the version's URL prefix
// so page URLs and relative links carry it (mainline `latest` sits at "/").
const collections = [docsV0, docsV1, docsV2, docsV3, docsV4, docsV5];

const byId = new Map<string, DocsSource>(
  versions.map((version, index) => {
    const collection = collections[index];
    if (!collection) throw new Error(`no collection slot for version ${version.id}`);
    return [
      version.id,
      loader({
        baseUrl: versionBaseUrl(version),
        source: collection.toFumadocsSource(),
      }),
    ];
  }),
);

export function sourceFor(versionId: string): DocsSource | undefined {
  return byId.get(versionId);
}

export const latestSource: DocsSource = (() => {
  const latest = versions.find((version) => version.latest) ?? versions[0];
  const source = latest && byId.get(latest.id);
  if (!source) throw new Error("no latest version source");
  return source;
})();

/**
 * Whether a version holds a page at the given (unprefixed) slug, answered from
 * the server-side source maps. The layout uses this to resolve same-page
 * version-switch targets at render time, so no per-version slug list is ever
 * serialized into the client payload.
 */
export function versionHasSlug(versionId: string, slug: string[]): boolean {
  return byId.get(versionId)?.getPage(slug) !== undefined;
}
