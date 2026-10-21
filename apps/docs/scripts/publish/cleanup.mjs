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

/** @typedef {(options: { prefix: string; limit?: number; mode?: "folded"; cursor?: string }) => Promise<{ blobs: { url?: string; uploadedAt: Date | string }[]; folders?: string[]; hasMore?: boolean; cursor?: string }>} ListPage */

async function* pages(listPage, options) {
  let cursor;
  do {
    const page = await listPage({ ...options, cursor });
    yield page;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

async function* foldedFolders(listPage, prefix) {
  for await (const page of pages(listPage, { prefix, mode: "folded", limit: 1000 })) {
    yield* page.folders ?? [];
  }
}

async function indexTime(prefix, listPage) {
  const [index] = (await listPage({ prefix: `${prefix}/_publish.json`, limit: 1 })).blobs;
  return index ? new Date(index.uploadedAt) : undefined;
}

/**
 * The newer of a prefix's index and upload marker; undefined when it has no index.
 * @param {string} prefix
 * @param {ListPage} listPage
 */
export async function lastActivity(prefix, listPage) {
  const index = await indexTime(prefix, listPage);
  if (!index) return undefined;
  const [marker] = (await listPage({ prefix: `${prefix}/${UPLOADING_KEY}`, limit: 1 })).blobs;
  return new Date(Math.max(index, marker ? new Date(marker.uploadedAt) : 0));
}

/**
 * Why a prefix must be kept right now, or undefined when it may be deleted.
 * @param {{ prefix: string; listPage: ListPage; now: Date; graceMs: number }} input
 */
export async function keepReason({ prefix, listPage, now, graceMs }) {
  const latest = await lastActivity(prefix, listPage);
  if (latest === undefined) return "its _publish.json is gone";
  if (now.getTime() - latest.getTime() < graceMs) {
    return `saw upload activity at ${latest.toISOString()}`;
  }
  return undefined;
}

async function listPrefixes(listPage, log) {
  // versions/<id>/<sha>/... : fold twice to enumerate prefixes, then age each by its _publish.json.
  const prefixes = [];
  for await (const idFolder of foldedFolders(listPage, "versions/")) {
    for await (const shaFolder of foldedFolders(listPage, idFolder)) {
      const prefix = shaFolder.replace(/\/$/, "");
      const uploadedAt = await indexTime(prefix, listPage);
      if (!uploadedAt) {
        // upload.mjs writes _publish.json last, so this is an upload in flight, not an orphan.
        log(`cleanup: ${shaFolder} has no _publish.json yet; skipping`);
        continue;
      }
      prefixes.push({ prefix, uploadedAt });
    }
  }
  return prefixes;
}

/**
 * @param {{
 *   items: unknown;
 *   listPage: ListPage;
 *   delPage: (urls: string[]) => Promise<unknown>;
 *   now?: () => Date;
 *   graceMs: number;
 *   dryRun?: boolean;
 *   log?: (line: string) => void;
 *   retry?: Parameters<typeof withBlobRetry>[1];
 * }} input
 */
export async function runCleanup({
  items,
  listPage,
  delPage,
  now = () => new Date(),
  graceMs,
  dryRun = false,
  log = console.log,
  retry = {},
}) {
  const referenced = referencedPrefixes(items);
  const doomed = planCleanup({
    prefixes: await listPrefixes(listPage, log),
    referenced,
    now: now(),
    graceMs,
  });
  for (const prefix of doomed) {
    // Last gate before a destructive call: planCleanup already filtered on
    // the shape, so this can only fail if that filter is ever loosened.
    assertArchivePrefix(prefix);
    const urls = [];
    for await (const page of pages(listPage, { prefix: `${prefix}/`, limit: 1000 })) {
      urls.push(...page.blobs.map((b) => b.url));
    }
    // The re-read sits inside the retried closure so a delete retried after a 429 checks again.
    const kept = await withBlobRetry(
      async () => {
        const reason = await keepReason({ prefix, listPage, now: now(), graceMs });
        if (reason) return reason;
        if (!dryRun && urls.length > 0) await delPage(urls);
        return undefined;
      },
      { ...retry, key: `delete ${prefix}` },
    );
    if (kept) log(`cleanup: ${prefix} ${kept}; skipping`);
    else log(`${dryRun ? "would delete" : "deleted"} ${prefix} (${urls.length} objects)`);
  }
  if (doomed.length === 0) log("nothing to clean up");
}

if (process.argv[1]?.endsWith("cleanup.mjs")) {
  const token = need("BLOB_READ_WRITE_TOKEN");
  await runCleanup({
    items: await readManifestItems({
      token: need("DOCS_VERSIONS_WRITE_TOKEN"),
      teamId: need("VERCEL_TEAM_ID"),
      configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
    }),
    listPage: (options) => listWithRetry({ ...options, token }),
    delPage: (urls) => del(urls, { token }),
    graceMs: 7 * 24 * 60 * 60 * 1000,
    dryRun: process.argv.includes("--dry-run"),
  });
}
