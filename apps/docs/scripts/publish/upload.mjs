#!/usr/bin/env node
// Upload a laid-out version to the private archive under its immutable prefix.
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  DEV_KEY,
  MAX_VERSION_REDIRECTS_BYTES,
  VERSION_REDIRECTS_KEY,
  lineKey,
  readBlobTextWithLimit,
  tagKey,
} from "@coder/docs-manifest";
import { copy, get, put } from "@vercel/blob";
import { contentTypeFor } from "../archive-layout-helpers.mjs";
import { logBlobRetry, withBlobRetry } from "./blob-retry.mjs";
import { describeForLog, isSafeArtifactPath, readPublishIndex } from "./publish-index.mjs";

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

/**
 * The archive prefix the manifest currently serves this plan's version from,
 * or undefined when it has none (a first publish, or a Vercel deployment).
 *
 * @param {{ items: Record<string, unknown>; plan: { kind: string; id: string } }} input
 */
export function liveArchivePrefix({ items, plan }) {
  const key =
    plan.kind === "line" ? lineKey(plan.id) : plan.kind === "tag" ? tagKey(plan.id) : DEV_KEY;
  const deployment = items[key]?.deployment;
  if (typeof deployment !== "string") return undefined;
  const prefix = new URL(deployment).pathname.replace(/^\/+/, "");
  return isArchivePrefix(prefix) ? prefix : undefined;
}

// Written by this uploader, never by the build job, so each hash describes
// bytes the publisher itself put (or copied from an object it put) under the
// prefix. That is what makes it safe to copy from on the next publish:
// `_publish.json` hashes are the untrusted build's claims.
const OBJECTS_KEY = "_objects.json";

// Far above a real record (one short entry per file); refuses a runaway one.
const MAX_RECORDED_OBJECTS_BYTES = 16 * 1024 * 1024;

/** Written first by every upload, so cleanup can tell a prefix being re-uploaded from an idle orphan. */
export const UPLOADING_KEY = "_uploading.json";

async function readRecordedObjects({ prefix, token, blobGet, onReuseSkipped }) {
  try {
    const result = await withBlobRetry(
      () => blobGet(`${prefix}/${OBJECTS_KEY}`, { access: "private", useCache: false, token }),
      { key: `${prefix}/${OBJECTS_KEY}` },
    );
    if (!result?.stream) throw new Error("not found");
    const text = await readBlobTextWithLimit(
      { stream: result.stream, size: result.blob?.size },
      MAX_RECORDED_OBJECTS_BYTES,
    );
    if (text === null) throw new Error(`larger than ${MAX_RECORDED_OBJECTS_BYTES} bytes`);
    let recorded;
    try {
      recorded = JSON.parse(text);
    } catch {
      throw new Error("not valid JSON");
    }
    if (recorded?.version !== 1 || typeof recorded.files !== "object" || recorded.files === null) {
      throw new Error("unrecognised format");
    }
    return new Map(Object.entries(recorded.files).map(([file, entry]) => [file, entry?.sha256]));
  } catch (error) {
    onReuseSkipped({ prefix, reason: error.message });
    return new Map();
  }
}

/** @param {{ prefix: string; reason: string }} info */
function logReuseSkipped({ prefix, reason }) {
  console.warn(
    `upload: nothing to reuse from ${prefix} (${prefix}/${OBJECTS_KEY}: ${reason}); uploading every object`,
  );
}

// The prefix is versions/<id>/<sha>: stable for a given ref+commit, so a
// retry of the same commit re-uploads onto itself. Always allowing overwrite
// here is what makes that retry succeed instead of dying on the first object
// that already exists; "a tag is published once" is enforced separately, by
// the manifest tag-exists check, not by refusing to overwrite an archive
// object.
//
// `reuseFrom` names an earlier prefix of the same version: every object whose
// bytes hash to what that prefix's `_objects.json` recorded is copied server
// side instead of uploaded. A missing record or a failed copy only costs the
// upload it would have saved.
//
// `blobPut`, `blobCopy`, and `blobGet` are the injection seams the tests use
// to observe what would be uploaded; production always uses `@vercel/blob`.
// `read` loads a file's bytes, called in the same tick the file is claimed.
// `retry` is passed through to `withBlobRetry` (its `sleep`/`now`/`jitter`
// seams, budget, and logger), and `onShed` hears each time the run lowers its
// own concurrency.
export async function uploadDir({
  dir,
  prefix,
  token,
  concurrency = DEFAULT_UPLOAD_CONCURRENCY,
  reuseFrom,
  blobPut = put,
  read = readFile,
  blobCopy = copy,
  blobGet = get,
  retry = {},
  onShed = logShed,
  onReuseSkipped = logReuseSkipped,
}) {
  assertArchivePrefix(prefix);
  if (reuseFrom !== undefined) assertArchivePrefix(reuseFrom);
  const index = await readPublishIndex(path.join(dir, "_publish.json"));
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((p) => p !== "_publish.json")
    .toSorted();
  for (const file of files) {
    if (!isSafeArtifactPath(file)) {
      throw new Error(
        `upload: the artifact has a file with an unsafe path: ${describeForLog(file)}`,
      );
    }
    // Underscore-prefixed root keys are reserved for the publisher.
    if (!file.includes("/") && file.startsWith("_") && file !== VERSION_REDIRECTS_KEY) {
      throw new Error(`upload: the artifact carries a reserved root file: ${describeForLog(file)}`);
    }
  }
  if (files.length === 0)
    throw new Error(`upload: ${dir} has no files to upload (besides _publish.json)`);
  if (files.includes(VERSION_REDIRECTS_KEY)) {
    const { size } = await stat(path.join(dir, VERSION_REDIRECTS_KEY));
    if (size > MAX_VERSION_REDIRECTS_BYTES) {
      throw new Error(
        `upload: ${VERSION_REDIRECTS_KEY} is larger than ${MAX_VERSION_REDIRECTS_BYTES} bytes (${size})`,
      );
    }
  }
  const reusable =
    reuseFrom === undefined || reuseFrom === prefix
      ? new Map()
      : await readRecordedObjects({ prefix: reuseFrom, token, blobGet, onReuseSkipped });
  const recorded = {};
  let copied = 0;
  let copiedBytes = 0;
  let uploadedBytes = 0;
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
  function withShedding(key, call) {
    let seen;
    return withBlobRetry(
      () => {
        seen = limit;
        return call();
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
  const putWithRetry = (key, body, options) => withShedding(key, () => blobPut(key, body, options));

  async function reuse(file, options) {
    try {
      return await withShedding(`${prefix}/${file}`, () =>
        blobCopy(`${reuseFrom}/${file}`, `${prefix}/${file}`, options),
      );
    } catch {
      return undefined;
    }
  }

  async function worker(id) {
    while (id < limit && next < files.length) {
      const file = files[next++];
      if (!byPath.has(file)) throw new Error(`${file} is not in _publish.json`);
      const body = await read(path.join(dir, ...file.split("/")));
      const hash = createHash("sha256").update(body).digest("hex");
      // The key-derived options are spread first: a field added to that helper
      // later must never be able to override the flags that follow it.
      const options = {
        ...uploadOptionsFor(file),
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        token,
      };
      let result = reusable.get(file) === hash ? await reuse(file, options) : undefined;
      if (result) {
        copied++;
        copiedBytes += body.length;
      } else {
        result = await putWithRetry(`${prefix}/${file}`, body, options);
        uploadedBytes += body.length;
      }
      recorded[file] = { sha256: hash, bytes: body.length };
      storeOrigin ??= new URL(result.url).origin;
    }
  }
  await putWithRetry(`${prefix}/${UPLOADING_KEY}`, JSON.stringify({ version: 1 }), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json; charset=utf-8",
    cacheControlMaxAge: 60,
    token,
  });
  await Promise.all(Array.from({ length: concurrency }, (_, id) => worker(id)));
  const recordedFiles = Object.fromEntries(
    Object.entries(recorded).toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );
  await putWithRetry(
    `${prefix}/${OBJECTS_KEY}`,
    JSON.stringify({ version: 1, files: recordedFiles }),
    {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json; charset=utf-8",
      cacheControlMaxAge: 60,
      token,
    },
  );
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
  return { storeOrigin, count: files.length, copied, copiedBytes, uploadedBytes };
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

const mb = (bytes) => (bytes / 1e6).toFixed(1);

if (process.argv[1]?.endsWith("upload.mjs")) {
  const args = process.argv.slice(2);
  const dir = flag(args, "--dir");
  const prefix = flag(args, "--prefix");
  const manifestFile = flag(args, "--reuse-manifest");
  const planFile = flag(args, "--plan");
  let reuseFrom;
  if (manifestFile && planFile) {
    const { items } = JSON.parse(await readFile(manifestFile, "utf8"));
    const plan = JSON.parse(await readFile(planFile, "utf8"));
    reuseFrom = liveArchivePrefix({ items, plan });
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!dir || !prefix || !token) {
    process.stderr.write(
      "usage: BLOB_READ_WRITE_TOKEN=... upload.mjs --dir .archive --prefix versions/<id>/<sha> [--reuse-manifest manifest.json --plan plan.json]\n",
    );
    process.exit(1);
  }
  assertArchivePrefix(prefix);
  const concurrency = uploadConcurrency(process.env);
  const started = Date.now();
  const { storeOrigin, count, copied, copiedBytes, uploadedBytes } = await uploadDir({
    dir,
    prefix,
    token,
    concurrency,
    reuseFrom,
  });
  process.stdout.write(`${storeOrigin}\n`);
  const reused = reuseFrom
    ? `, ${copied} copied from ${reuseFrom} (${mb(copiedBytes)} MB not re-sent)`
    : "";
  process.stderr.write(
    `uploaded ${count} files to ${prefix} in ${((Date.now() - started) / 1000).toFixed(1)}s at concurrency ${concurrency}: ${mb(uploadedBytes)} MB sent${reused}\n`,
  );
}
