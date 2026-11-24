import { ROUTED_PRODUCTS } from "@coder/docs-config/client";
import type { DocsSource } from "@coder/docs-next";
import {
  navTitlePlugin,
  productRootsPlugin,
  stateBadgesPlugin,
  versionBaseUrl,
} from "@coder/docs-next";
import { loader } from "fumadocs-core/source";
import { openapiPlugin } from "fumadocs-openapi/server";

// The generated content collections stay below the package imports. This
// module is the one place the seven route handlers (api/search and the llms
// routes) reach the compiled corpus, and Turbopack decides from the order it
// meets these imports whether the ~61 MB server root chunk holding the corpus
// is shared across the handlers or emitted once for api/search and once for
// the llms routes. With the collections first, it is emitted twice, which is
// enough extra build memory to have the Vercel container kill the build.
// Oxfmt's import sorting stays off for this reason, and
// scripts/source-import-order.test.mjs fails if the order changes.
import slugManifest from "@/.generated/slug-manifest.json";
import { docsV0, docsV1, docsV2, docsV3, docsV4, docsV5 } from "@/.source/server";
import { versions } from "./versions";

// One Fumadocs source per version, each loaded with the version's URL prefix
// so page URLs and relative links carry it (mainline `latest` sits at "/"),
// and with the plugins that put a page's manifest state pills, or an API
// operation's method badge, on its sidebar item and make the code-server
// folder, where a version has one, a root folder.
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
        plugins: [
          navTitlePlugin(),
          stateBadgesPlugin(),
          openapiPlugin(),
          productRootsPlugin(ROUTED_PRODUCTS),
        ],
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
// the switcher still needs to know which pages the others hold.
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
