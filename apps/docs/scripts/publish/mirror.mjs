#!/usr/bin/env node
// Public, unprotected copy of /versions.json for consumers outside the docs
// host. Assembled from the store with the router's own function; only
// generatedAt differs from what the router serves.
import { put } from "@vercel/blob";
import {
  assembleVersionsDocument,
  parseManifestItems,
  readManifestItems,
} from "@coder/docs-manifest";
import { withBlobRetry } from "./blob-retry.mjs";

export function mirrorVersions({ items, now }) {
  const document = assembleVersionsDocument(parseManifestItems(items), now);
  return { body: JSON.stringify(document), document };
}

if (process.argv[1]?.endsWith("mirror.mjs")) {
  const need = (name) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} must be set`);
    return v;
  };
  const items = await readManifestItems({
    token: need("DOCS_VERSIONS_WRITE_TOKEN"),
    teamId: need("VERCEL_TEAM_ID"),
    configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  });
  const { body, document } = mirrorVersions({ items, now: new Date() });
  // The mirror store has its own rate limit, and every publish in a batch
  // refreshes the mirror at about the same time; wait it out rather than fail
  // a publish whose manifest write has already landed.
  const result = await withBlobRetry(
    () =>
      put("versions.json", body, {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json; charset=utf-8",
        cacheControlMaxAge: 60,
        token: need("BLOB_READ_WRITE_TOKEN_MIRROR"),
      }),
    { key: "versions.json" },
  );
  console.log(
    `mirrored ${document.lines.length} lines and ${document.tags.length} tags to ${result.url}`,
  );
}
