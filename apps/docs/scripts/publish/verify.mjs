#!/usr/bin/env node
// Read the published prefix back and prove it matches what was uploaded,
// before the manifest points at it.
//
// What this proves, and what it does not: a green run means the upload
// completed, that the objects in the store hash to exactly what the publish
// index says was uploaded, and that this version's build output landed under
// the asset prefix the plan implies. It is a consistency and liveness gate, so
// the manifest never points at a half-uploaded or mislaid-out prefix. It is
// not an integrity check on the content, because `_publish.json` is produced
// by the build job that compiles untrusted coder/coder sources: the hashes it
// carries attest to what that job built, not to anything about whether the
// built pages are trustworthy. They are attacker-authored documentation, and
// serving them under their own archive prefix is the design.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { get } from "@vercel/blob";
import { normalizeBasePath, versionAssetPrefix } from "../single-version.mjs";
import { assertArchivePrefix } from "./upload.mjs";

const stripLeadingSlash = (value) => value.replace(/^\/+/, "");
const join = (...parts) => parts.filter(Boolean).join("/");

/**
 * Where this version's pages and its `_next/` assets must have landed inside
 * the archive prefix: the same two inputs (the plan and DOCS_BASE_PATH) that
 * `archive-layout.mjs` used to place them.
 *
 * @param {{ id: string; label: string; ref: string; root: boolean }} plan
 * @param {string} basePath - already through normalizeBasePath
 */
export function expectedPrefixes(plan, basePath) {
  const version = { id: plan.id, label: plan.label, ref: plan.ref, latest: plan.root };
  return {
    pagePrefix: stripLeadingSlash(plan.root ? basePath : `${basePath}/@${plan.id}`),
    assetPrefix: stripLeadingSlash(versionAssetPrefix(version, basePath) ?? ""),
  };
}

/**
 * Every key this script reads back is derived from the same DOCS_BASE_PATH the
 * layout used, so an archive laid out under an entirely wrong prefix is still
 * self-consistent and still verifies green. The one property that cannot be
 * faked by agreement is emptiness: a real version always ships fingerprinted
 * build output, so the index must list at least one `_next/static/` object
 * under the asset prefix this plan expects, and a layout that put them
 * somewhere else fails here rather than at the router.
 *
 * @param {{ files: { path: string }[] }} index - the parsed _publish.json
 * @param {string} assetPrefix - from expectedPrefixes, no leading slash
 */
export function checkAssetPrefix(index, assetPrefix) {
  const expected = join(assetPrefix, "_next/static/");
  return { ok: index.files.some((file) => file.path.startsWith(expected)), expected };
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("verify.mjs")) {
  const args = process.argv.slice(2);
  const prefix = flag(args, "--prefix");
  const planFile = flag(args, "--plan");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!prefix || !planFile || !token) {
    process.stderr.write("usage: verify.mjs --prefix versions/<id>/<sha> --plan plan.json\n");
    process.exit(1);
  }
  assertArchivePrefix(prefix);
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
  const { pagePrefix, assetPrefix } = expectedPrefixes(plan, basePath);

  const read = async (key) => {
    const result = await get(`${prefix}/${key}`, { access: "private", useCache: false, token });
    if (!result || !result.stream) return null;
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  };

  let failures = 0;
  const indexBytes = await read("_publish.json");
  if (!indexBytes) {
    console.error("FAIL _publish.json is missing; the upload did not complete");
    process.exit(1);
  }
  const index = JSON.parse(indexBytes.toString("utf8"));
  const assets = checkAssetPrefix(index, assetPrefix);
  console.log(`${assets.ok ? "ok  " : "FAIL"} ${assets.expected}* (build output under the expected asset prefix)`);
  if (!assets.ok) {
    console.error(`no _publish.json entry starts with ${assets.expected}; this version's build output was laid out somewhere other than the prefix DOCS_BASE_PATH implies`);
    failures++;
  }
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
}
