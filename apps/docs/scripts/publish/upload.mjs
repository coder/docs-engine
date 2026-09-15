#!/usr/bin/env node
// Upload a laid-out version to the private archive under its immutable prefix.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";
import { contentTypeFor } from "../archive-layout-helpers.mjs";

const ARCHIVE_PREFIX = /^versions\/(\d+\.\d+(\.\d+)?|main)\/[0-9a-f]{40}$/;

export function archivePrefix({ id, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`sha must be a 40-hex commit: ${sha}`);
  if (!/^(\d+\.\d+(\.\d+)?|main)$/.test(id)) throw new Error(`id must be X.Y, X.Y.Z, or main: ${id}`);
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
    cacheControlMaxAge: file.includes("_next/static/") ? 31536000 : 60,
  };
}

// The prefix is versions/<id>/<sha>: stable for a given ref+commit, so a
// retry of the same commit re-uploads onto itself. Always allowing overwrite
// here is what makes that retry succeed instead of dying on the first object
// that already exists; "a tag is published once" is enforced separately, by
// the manifest tag-exists check, not by refusing to overwrite an archive
// object.
//
// `blobPut` is the injection seam the tests use to observe what would be
// uploaded; production always uses `@vercel/blob`'s `put`.
export async function uploadDir({ dir, prefix, token, concurrency = 16, blobPut = put }) {
  assertArchivePrefix(prefix);
  const index = JSON.parse(await readFile(path.join(dir, "_publish.json"), "utf8"));
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((p) => p !== "_publish.json")
    .sort();
  if (files.length === 0) throw new Error(`upload: ${dir} has no files to upload (besides _publish.json)`);
  let storeOrigin;
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      if (!byPath.has(file)) throw new Error(`${file} is not in _publish.json`);
      const body = await readFile(path.join(dir, ...file.split("/")));
      // The key-derived options are spread first: a field added to that helper
      // later must never be able to override the flags that follow it.
      const result = await blobPut(`${prefix}/${file}`, body, {
        ...uploadOptionsFor(file),
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        token,
      });
      storeOrigin ??= new URL(result.url).origin;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  // The index goes last: its presence means every file above it is there.
  await blobPut(`${prefix}/_publish.json`, JSON.stringify(index), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json; charset=utf-8",
    cacheControlMaxAge: 60,
    token,
  });
  return { storeOrigin, count: files.length };
}

if (process.argv[1]?.endsWith("upload.mjs")) {
  const args = process.argv.slice(2);
  const dir = flag(args, "--dir");
  const prefix = flag(args, "--prefix");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!dir || !prefix || !token) {
    process.stderr.write("usage: BLOB_READ_WRITE_TOKEN=... upload.mjs --dir .archive --prefix versions/<id>/<sha>\n");
    process.exit(1);
  }
  assertArchivePrefix(prefix);
  const { storeOrigin, count } = await uploadDir({ dir, prefix, token });
  process.stdout.write(`${storeOrigin}\n`);
  process.stderr.write(`uploaded ${count} files to ${prefix}\n`);
}
