import type { DocsSource } from "@coder/docs-next";
import { versionBaseUrl } from "@coder/docs-next";
import { loader } from "fumadocs-core/source";
import { docsV0, docsV1, docsV2, docsV3, docsV4, docsV5 } from "@/.source/server";
import slugManifest from "@/.generated/slug-manifest.json";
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

// Written by scripts/sync-docs.mjs for every version in one sync, so it covers
// versions this build did not compile: under the per-version build
// (scripts/build-versions.mjs) only one version's collection has pages, and
// the switcher still needs to know which pages the others hold (DOCS-845).
const slugsByVersion = new Map<string, Set<string>>(
  Object.entries(slugManifest as Record<string, string[]>).map(([id, routes]) => [
    id,
    new Set(routes),
  ]),
);

/**
 * Whether a version holds a page at the given (unprefixed) slug, answered from
 * the sync's slug manifest. The layout uses this to resolve same-page
 * version-switch targets at render time, so no per-version slug list is ever
 * serialized into the client payload.
 */
export function versionHasSlug(versionId: string, slug: string[]): boolean {
  return slugsByVersion.get(versionId)?.has(slug.join("/")) ?? false;
}
