#!/usr/bin/env node
// Upload a laid-out version to the private archive under its immutable prefix.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";
import { contentTypeFor } from "../archive-layout-helpers.mjs";
import { logBlobRetry, withBlobRetry } from "./blob-retry.mjs";

const ARCHIVE_PREFIX = /^versions\/(\d+\.\d+(\.\d+)?|main)\/[0-9a-f]{40}$/;

export function archivePrefix({ id, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`sha must be a 40-hex commit: ${sha}`);
  if (!/^(\d+\.\d+(\.\d+)?|main)$/.test(id))
    throw new Error(`id must be X.Y, X.Y.Z, or main: ${id}`);
  // The per-field checks above exist for their error messages; ARCHIVE_PREFIX
  // stays the one authority on the shape, so the constructor and the assertion
  // can never drift apart.
  return assertArchivePrefix(`versions/${id}/${sha}`);
}

/**
 * Whether a string is a prefix a publish can own, without throwing. The
 * destructive path (cleanup) uses this to decide what to leave alone;
 * everything that is about to read or write uses `assertArchivePrefix`, so a
 * malformed prefix fails loudly rather than being quietly skipped.
 *
 * @param {unknown} prefix
 * @returns {boolean}
 */
export function isArchivePrefix(prefix) {
  return typeof prefix === "string" && ARCHIVE_PREFIX.test(prefix);
}

/**
 * Every archive key is `versions/<id>/<sha>/<file>`, and the prefix half of
 * that is the only thing keeping one version's objects out of another's. A
 * prefix that arrives as a string — from a CLI flag, a workflow expression —
 * has not been through `archivePrefix`, so assert the shape here before it
 * reaches a `put` or a `get`: a traversal segment, a leading slash, or a
 * loosely-shaped id would write or read outside the prefix this publish owns.
 *
 * @param {string} prefix
 * @returns {string} the same prefix, so it can be asserted inline
 */
export function assertArchivePrefix(prefix) {
  if (!isArchivePrefix(prefix)) {
    throw new Error(`prefix must be versions/<id>/<sha> with a 40-hex lowercase sha: ${prefix}`);
  }
  return prefix;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

/**
 * How long the store's own CDN may keep an archive object. Every object lives
 * under `versions/<id>/<sha>/`, so a publish never changes the bytes behind a
 * key: a new commit is a new prefix, and a retry of the same commit re-uploads
 * the same bytes. The router reads through that cache and sets the
 * client-facing `Cache-Control` itself (pages revalidate at the edge every
 * minute regardless of this value), so a year here only decides whether the
 * router's misses are answered by the store's CDN or by origin storage. The
 * one in-place rewrite, an emergency tag republish, is covered by the store's
 * overwrite propagation, which Vercel documents at up to 60 seconds whatever
 * the object's TTL.
 */
const ARCHIVE_OBJECT_MAX_AGE = 31536000;

/**
 * What an object is uploaded with, derived from its key alone.
 *
 * `_publish.json` is written by the build job, which compiles untrusted
 * coder/coder content, so nothing in it decides a response header: the content
 * type comes from the key's own extension, exactly as the layout step computed
 * it, and never from the index's `contentType` field.
 *
 * @param {string} file - the prefix-relative key
 */
export function uploadOptionsFor(file) {
  return {
    contentType: contentTypeFor(file),
    cacheControlMaxAge: ARCHIVE_OBJECT_MAX_AGE,
  };
}

export const DEFAULT_UPLOAD_CONCURRENCY = 16;

// The prefix is versions/<id>/<sha>: stable for a given ref+commit, so a
// retry of the same commit re-uploads onto itself. Always allowing overwrite
// here is what makes that retry succeed instead of dying on the first object
// that already exists; "a tag is published once" is enforced separately, by
// the manifest tag-exists check, not by refusing to overwrite an archive
// object.
//
// `blobPut` is the injection seam the tests use to observe what would be
// uploaded; production always uses `@vercel/blob`'s `put`. `read` loads a
// file's bytes, called in the same tick the file is claimed. `retry` is passed
// through to `withBlobRetry` (its `sleep`/`now`/`jitter` seams, budget, and
// logger), and `onShed` hears each time the run lowers its own concurrency.
export async function uploadDir({
  dir,
  prefix,
  token,
  concurrency = DEFAULT_UPLOAD_CONCURRENCY,
  blobPut = put,
  read = readFile,
  retry = {},
  onShed = logShed,
}) {
  assertArchivePrefix(prefix);
  const index = JSON.parse(await readFile(path.join(dir, "_publish.json"), "utf8"));
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((p) => p !== "_publish.json")
    .sort();
  if (files.length === 0)
    throw new Error(`upload: ${dir} has no files to upload (besides _publish.json)`);
  let storeOrigin;
  let next = 0;

  // Load shedding. The store's rate limit is per store, so when it refuses a
  // put the right response is not only to wait but to send less: `limit` is
  // how many workers may still pull files, and a 429 halves it for the rest
  // of the run, down to SHED_FLOOR. Workers whose id is at or past the limit
  // finish the file they hold and stop; the survivors drain the rest, so every
  // file is still uploaded exactly once. A burst of refusals sheds once, not
  // once per worker: each attempt remembers the limit it started under and
  // only halves if no other worker has halved it since.
  let limit = concurrency;
  function shed(seen) {
    if (seen !== limit) return;
    const to = Math.max(SHED_FLOOR, Math.floor(limit / 2));
    if (to === limit) return;
    limit = to;
    onShed({ from: seen, to });
  }
  const onRetry = retry.onRetry ?? logBlobRetry;
  function putWithRetry(key, body, options) {
    let seen;
    return withBlobRetry(
      () => {
        seen = limit;
        return blobPut(key, body, options);
      },
      {
        ...retry,
        key,
        onRetry: (info) => {
          shed(seen);
          onRetry(info);
        },
      },
    );
  }

  async function worker(id) {
    while (id < limit && next < files.length) {
      const file = files[next++];
      if (!byPath.has(file)) throw new Error(`${file} is not in _publish.json`);
      const body = await read(path.join(dir, ...file.split("/")));
      // The key-derived options are spread first: a field added to that helper
      // later must never be able to override the flags that follow it.
      const result = await putWithRetry(`${prefix}/${file}`, body, {
        ...uploadOptionsFor(file),
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        token,
      });
      storeOrigin ??= new URL(result.url).origin;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, (_, id) => worker(id)));
  // The index goes last: its presence means every file above it is there. It
  // keeps a short TTL, unlike the objects above: it is the one key a prefix
  // rewrites with different content (the previous mainline republished under
  // its `@<id>` layout), and it is read back by the publisher, never by the
  // router.
  await putWithRetry(`${prefix}/_publish.json`, JSON.stringify(index), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json; charset=utf-8",
    cacheControlMaxAge: 60,
    token,
  });
  return { storeOrigin, count: files.length };
}

// The fewest workers a rate-limited run drops to. Two keeps the upload
// moving while the batch that caused the contention drains.
export const SHED_FLOOR = 2;

/** @param {{ from: number; to: number }} change */
function logShed({ from, to }) {
  console.warn(
    `upload: rate limited; lowering concurrency ${from} -> ${to} for the rest of this run`,
  );
}

/**
 * How many puts run at once, from `DOCS_UPLOAD_CONCURRENCY` when set. The
 * publisher exposes it as a workflow variable so a store's rate limits can be
 * probed on a real publish without a code change; unset means the default.
 * Anything that is not a whole number of at least 1 is refused rather than
 * silently clamped, because a typo here would otherwise change every publish
 * without a failing step.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {number}
 */
export function uploadConcurrency(env) {
  const raw = env.DOCS_UPLOAD_CONCURRENCY;
  if (raw === undefined || raw === "") return DEFAULT_UPLOAD_CONCURRENCY;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`DOCS_UPLOAD_CONCURRENCY must be a whole number of at least 1: ${raw}`);
  }
  return Number(raw);
}

if (process.argv[1]?.endsWith("upload.mjs")) {
  const args = process.argv.slice(2);
  const dir = flag(args, "--dir");
  const prefix = flag(args, "--prefix");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!dir || !prefix || !token) {
    process.stderr.write(
      "usage: BLOB_READ_WRITE_TOKEN=... upload.mjs --dir .archive --prefix versions/<id>/<sha>\n",
    );
    process.exit(1);
  }
  assertArchivePrefix(prefix);
  const concurrency = uploadConcurrency(process.env);
  const started = Date.now();
  const { storeOrigin, count } = await uploadDir({ dir, prefix, token, concurrency });
  process.stdout.write(`${storeOrigin}\n`);
  process.stderr.write(
    `uploaded ${count} files to ${prefix} in ${((Date.now() - started) / 1000).toFixed(1)}s at concurrency ${concurrency}\n`,
  );
}
