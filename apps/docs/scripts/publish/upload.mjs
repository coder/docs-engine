#!/usr/bin/env node
// Upload a laid-out version to the private archive under its immutable prefix.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";

export function archivePrefix({ id, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`sha must be a 40-hex commit: ${sha}`);
  if (!/^(\d+\.\d+(\.\d+)?|main)$/.test(id)) throw new Error(`id must be X.Y, X.Y.Z, or main: ${id}`);
  return `versions/${id}/${sha}`;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

// The prefix is versions/<id>/<sha>: stable for a given ref+commit, so a
// retry of the same commit re-uploads onto itself. Always allowing overwrite
// here is what makes that retry succeed instead of dying on the first object
// that already exists; "a tag is published once" is enforced separately, by
// the manifest tag-exists check, not by refusing to overwrite an archive
// object (task 7 review I2).
async function uploadDir({ dir, prefix, token, concurrency = 16 }) {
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
      const meta = byPath.get(file);
      if (!meta) throw new Error(`${file} is not in _publish.json`);
      const body = await readFile(path.join(dir, ...file.split("/")));
      const result = await put(`${prefix}/${file}`, body, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: meta.contentType,
        cacheControlMaxAge: file.includes("_next/static/") ? 31536000 : 60,
        token,
      });
      storeOrigin ??= new URL(result.url).origin;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  // The index goes last: its presence means every file above it is there.
  await put(`${prefix}/_publish.json`, JSON.stringify(index), {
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
  const { storeOrigin, count } = await uploadDir({ dir, prefix, token });
  process.stdout.write(`${storeOrigin}\n`);
  process.stderr.write(`uploaded ${count} files to ${prefix}\n`);
}
