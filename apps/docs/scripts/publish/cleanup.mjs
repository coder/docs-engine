#!/usr/bin/env node
// Delete archive prefixes the manifest no longer references, after a grace
// period. Tag prefixes are never deleted here, whatever the manifest says.
import { del, list } from "@vercel/blob";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";
import { withBlobRetry } from "./blob-retry.mjs";
import { need } from "./env.mjs";
import { UPLOADING_KEY, assertArchivePrefix, isArchivePrefix } from "./upload.mjs";

const TAG_PREFIX = /^versions\/\d+\.\d+\.\d+\//;

export function referencedPrefixes(items) {
  const manifest = parseManifestItems(items);
  const all = [
    ...manifest.lines.values(),
    ...manifest.tags.values(),
    ...(manifest.dev ? [manifest.dev] : []),
  ];
  const referenced = new Set();
  for (const item of all) {
    const prefix = new URL(item.deployment).pathname.replace(/^\/+/, "");
    // A version can be served from a Vercel deployment rather than the
    // archive; only archive prefixes are ever deletion candidates, so only
    // those need recording. Anything else has no prefix to protect.
    //
    // This also pins the two ends of the comparison to the same shape. The
    // store listing strips a folder's trailing slash, so a deployment
    // pathname carrying one would miss the prefix it names and let a live
    // version read as an orphan. `deploymentUrl` in @coder/docs-manifest
    // already refuses a trailing slash, and `isArchivePrefix` refuses one
    // too, so the mismatch cannot reach the filter from either direction.
    if (isArchivePrefix(prefix)) referenced.add(prefix);
  }
  return referenced;
}

/** @param {{ prefixes: { prefix: string; uploadedAt: Date }[]; referenced: Set<string>; now: Date; graceMs: number }} input */
export function planCleanup({ prefixes, referenced, now, graceMs }) {
  // This function deletes what the manifest does NOT mention, so an empty
  // set of references does not mean "nothing is live", it means the manifest
  // could not be read as expected — and would authorize deleting every line
  // and dev prefix in the store. Absence of evidence must not authorize
  // destruction: refuse and make a human look.
  if (referenced.size === 0 && prefixes.length > 0) {
    throw new Error(
      `cleanup: the manifest references no archive prefixes while the store holds ${prefixes.length}; refusing to treat every prefix as an orphan`,
    );
  }
  return (
    prefixes
      // Only ever consider something shaped like a prefix a publish owns. A
      // listing entry that is not is left alone rather than deleted: an
      // unrecognized key is a reason to look, not a reason to remove.
      .filter(({ prefix }) => isArchivePrefix(prefix))
      .filter(({ prefix }) => !referenced.has(prefix) && !TAG_PREFIX.test(prefix))
      .filter(({ uploadedAt }) => now.getTime() - uploadedAt.getTime() >= graceMs)
      .map(({ prefix }) => prefix)
  );
}

// Every store call below goes through the API path that answers a rate limit
// with `BlobServiceRateLimited`. Cleanup runs at the tail of every publish, so
// a batch of publishes lists and deletes at the same moment it uploads; wait
// out a refusal rather than fail a publish that has already gone live.
const listWithRetry = (options) =>
  withBlobRetry(() => list(options), { key: `list ${options.prefix}` });

async function* foldedFolders(prefix, token) {
  let cursor;
  do {
    const page = await listWithRetry({ prefix, mode: "folded", limit: 1000, cursor, token });
    for (const folder of page.folders ?? []) yield folder;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

/**
 * When a prefix last saw upload activity: the newer of its `_publish.json`
 * (written last) and its `_uploading.json` (written first). A same-commit
 * re-upload keeps the old index until its final put, so the index alone would
 * age an in-flight upload out from under it. Undefined when there is no index.
 *
 * @param {string} prefix - without a trailing slash
 * @param {(options: { prefix: string; limit: number }) => Promise<{ blobs: { uploadedAt: Date | string }[] }>} listPage
 */
export async function lastActivity(prefix, listPage) {
  const [index] = (await listPage({ prefix: `${prefix}/_publish.json`, limit: 1 })).blobs;
  if (!index) return undefined;
  const [marker] = (await listPage({ prefix: `${prefix}/${UPLOADING_KEY}`, limit: 1 })).blobs;
  return new Date(Math.max(new Date(index.uploadedAt), marker ? new Date(marker.uploadedAt) : 0));
}

/**
 * Re-read a prefix's activity immediately before deleting it, because the
 * listing that chose it can be minutes old by the time its turn comes.
 *
 * @param {{ prefix: string; listPage: Parameters<typeof lastActivity>[1]; now: Date; graceMs: number }} input
 */
export async function stillDeletable({ prefix, listPage, now, graceMs }) {
  const latest = await lastActivity(prefix, listPage);
  return latest !== undefined && now.getTime() - latest.getTime() >= graceMs;
}

async function listPrefixes(token, listPage) {
  // versions/<id>/<sha>/... : fold twice to enumerate prefixes, then read the
  // upload time from each prefix's _publish.json object.
  const prefixes = [];
  for await (const idFolder of foldedFolders("versions/", token)) {
    for await (const shaFolder of foldedFolders(idFolder, token)) {
      const prefix = shaFolder.replace(/\/$/, "");
      const uploadedAt = await lastActivity(prefix, listPage);
      if (!uploadedAt) {
        // upload.mjs writes _publish.json last, so a prefix without one is an
        // upload still in flight (or one that failed and will be retried), not
        // an old orphan. Never judge its age; leave it for a later run.
        console.log(`cleanup: ${shaFolder} has no _publish.json yet; skipping`);
        continue;
      }
      prefixes.push({ prefix, uploadedAt });
    }
  }
  return prefixes;
}

if (process.argv[1]?.endsWith("cleanup.mjs")) {
  const dryRun = process.argv.includes("--dry-run");
  const token = need("BLOB_READ_WRITE_TOKEN");
  const items = await readManifestItems({
    token: need("DOCS_VERSIONS_WRITE_TOKEN"),
    teamId: need("VERCEL_TEAM_ID"),
    configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  });
  const referenced = referencedPrefixes(items);
  const listPage = (options) => listWithRetry({ ...options, token });
  const prefixes = await listPrefixes(token, listPage);
  const graceMs = 7 * 24 * 60 * 60 * 1000;
  const doomed = planCleanup({
    prefixes,
    referenced,
    now: new Date(),
    graceMs,
  });
  for (const prefix of doomed) {
    // Last gate before a destructive call: planCleanup already filtered on
    // the shape, so this can only fail if that filter is ever loosened.
    assertArchivePrefix(prefix);
    if (!(await stillDeletable({ prefix, listPage, now: new Date(), graceMs }))) {
      console.log(`cleanup: ${prefix} saw upload activity since it was listed; skipping`);
      continue;
    }
    const urls = [];
    let cursor;
    do {
      const page = await listWithRetry({ prefix: `${prefix}/`, limit: 1000, cursor, token });
      urls.push(...page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    console.log(`${dryRun ? "would delete" : "deleting"} ${prefix} (${urls.length} objects)`);
    if (!dryRun && urls.length > 0) {
      await withBlobRetry(() => del(urls, { token }), { key: `delete ${prefix}` });
    }
  }
  if (doomed.length === 0) console.log("nothing to clean up");
}
