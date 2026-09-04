#!/usr/bin/env node
// Read the published prefix back and prove it matches what was uploaded,
// before the manifest points at it.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { get } from "@vercel/blob";
import { normalizeBasePath, versionAssetPrefix } from "../single-version.mjs";

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}
const args = process.argv.slice(2);
const prefix = flag(args, "--prefix");
const planFile = flag(args, "--plan");
const token = process.env.BLOB_READ_WRITE_TOKEN;
if (!prefix || !planFile || !token) {
  process.stderr.write("usage: verify.mjs --prefix versions/<id>/<sha> --plan plan.json\n");
  process.exit(1);
}
const plan = JSON.parse(await readFile(planFile, "utf8"));
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const version = { id: plan.id, label: plan.label, ref: plan.ref, latest: plan.root };
const assetPrefix = (versionAssetPrefix(version, basePath) ?? "").replace(/^\//, "");
const pagePrefix = (plan.root ? basePath : `${basePath}/@${plan.id}`).replace(/^\//, "");
const join = (...parts) => parts.filter(Boolean).join("/");

async function read(key) {
  const result = await get(`${prefix}/${key}`, { access: "private", useCache: false, token });
  if (!result || !result.stream) return null;
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

let failures = 0;
const indexBytes = await read("_publish.json");
if (!indexBytes) {
  console.error("FAIL _publish.json is missing; the upload did not complete");
  process.exit(1);
}
const index = JSON.parse(indexBytes.toString("utf8"));
const expected = new Map(index.files.map((f) => [f.path, f.sha256]));
for (const key of [join(pagePrefix, "index.html"), join(assetPrefix, "api/search")]) {
  const want = expected.get(key);
  const bytes = await read(key);
  const got = bytes ? createHash("sha256").update(bytes).digest("hex") : null;
  const ok = want !== undefined && got === want;
  console.log(`${ok ? "ok  " : "FAIL"} ${key}${ok ? "" : ` (indexed ${want ?? "no"}, read ${got ?? "nothing"})`}`);
  if (!ok) failures++;
}
if (failures > 0) {
  console.error(`${failures} check(s) failed; the manifest must not point at ${prefix}`);
  process.exit(1);
}
