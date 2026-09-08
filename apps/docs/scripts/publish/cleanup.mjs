#!/usr/bin/env node
// Delete archive prefixes the manifest no longer references, after a grace
// period. Tag prefixes are never deleted here, whatever the manifest says.
import { del, list } from "@vercel/blob";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";

const TAG_PREFIX = /^versions\/\d+\.\d+\.\d+\//;

export function referencedPrefixes(items) {
  const manifest = parseManifestItems(items);
  const all = [...manifest.lines.values(), ...manifest.tags.values(), ...(manifest.dev ? [manifest.dev] : [])];
  return new Set(all.map((item) => new URL(item.deployment).pathname.replace(/^\/+/, "")));
}

/** @param {{ prefixes: { prefix: string; uploadedAt: Date }[]; referenced: Set<string>; now: Date; graceMs: number }} input */
export function planCleanup({ prefixes, referenced, now, graceMs }) {
  return prefixes
    .filter(({ prefix }) => !referenced.has(prefix) && !TAG_PREFIX.test(prefix))
    .filter(({ uploadedAt }) => now.getTime() - uploadedAt.getTime() >= graceMs)
    .map(({ prefix }) => prefix);
}

async function* foldedFolders(prefix, token) {
  let cursor;
  do {
    const page = await list({ prefix, mode: "folded", limit: 1000, cursor, token });
    for (const folder of page.folders ?? []) yield folder;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

async function listPrefixes(token) {
  // versions/<id>/<sha>/... : fold twice to enumerate prefixes, then read the
  // upload time from each prefix's _publish.json object.
  const prefixes = [];
  for await (const idFolder of foldedFolders("versions/", token)) {
    for await (const shaFolder of foldedFolders(idFolder, token)) {
      const page = await list({ prefix: `${shaFolder}_publish.json`, limit: 1, token });
      const indexBlob = page.blobs[0];
      if (!indexBlob) {
        // upload.mjs writes _publish.json last, so a prefix without one is an
        // upload still in flight (or one that failed and will be retried), not
        // an old orphan. Never judge its age; leave it for a later run.
        console.log(`cleanup: ${shaFolder} has no _publish.json yet; skipping`);
        continue;
      }
      prefixes.push({ prefix: shaFolder.replace(/\/$/, ""), uploadedAt: new Date(indexBlob.uploadedAt) });
    }
  }
  return prefixes;
}

if (process.argv[1]?.endsWith("cleanup.mjs")) {
  const need = (name) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} must be set`);
    return v;
  };
  const dryRun = process.argv.includes("--dry-run");
  const token = need("BLOB_READ_WRITE_TOKEN");
  const items = await readManifestItems({ token: need("DOCS_VERSIONS_WRITE_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
  const referenced = referencedPrefixes(items);
  const prefixes = await listPrefixes(token);
  const doomed = planCleanup({ prefixes, referenced, now: new Date(), graceMs: 7 * 24 * 60 * 60 * 1000 });
  for (const prefix of doomed) {
    const urls = [];
    let cursor;
    do {
      const page = await list({ prefix: `${prefix}/`, limit: 1000, cursor, token });
      urls.push(...page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    console.log(`${dryRun ? "would delete" : "deleting"} ${prefix} (${urls.length} objects)`);
    if (!dryRun && urls.length > 0) await del(urls, { token });
  }
  if (doomed.length === 0) console.log("nothing to clean up");
}
