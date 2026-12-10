#!/usr/bin/env node
// Read the published prefix back and prove it matches what was uploaded,
// before the manifest points at it.
//
// What this proves, and what it does not: a green run means that the objects
// it reads back hash to what the publish index says was uploaded, that this
// version's build output landed under the asset prefix the plan implies, and,
// for a root publish, that the sitemap is indexed and lists at least one page.
// It reads a few keys, not the whole prefix, so it is a spot check rather than
// a survey; completeness comes from upload.mjs instead, which throws on the
// first failed object and writes `_publish.json` last, so the index existing
// means every object above it was uploaded. Together they are a consistency
// and liveness gate, so the manifest never points at a half-uploaded or
// mislaid-out prefix. None of it is an integrity check on the content,
// because `_publish.json` is produced by the build job that compiles
// untrusted coder/coder sources: the hashes it carries attest to what that
// job built, not to anything about whether the built pages are trustworthy.
// They are attacker-authored documentation, and serving them under their own
// archive prefix is the design.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { VERSION_REDIRECTS_KEY } from "@coder/docs-manifest";
import { versionSegment } from "@coder/docs-manifest/version-segment";
import { get } from "@vercel/blob";
import { JSDOM } from "jsdom";
import { normalizeBasePath, versionAssetPrefix } from "../single-version.mjs";
import { withBlobRetry } from "./blob-retry.mjs";
import { parsePublishIndex } from "./publish-index.mjs";
import { assertArchivePrefix } from "./upload.mjs";

const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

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
    pagePrefix: stripLeadingSlash(plan.root ? basePath : `${basePath}/${versionSegment(plan.id)}`),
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

/**
 * Whether `xml` is a sitemap with at least one `<loc>`, found by parsing it:
 * a comment or CDATA section that mentions one does not count. With `prefix`
 * (a site URL ending in `/`), every `<loc>` must also start with it or be the
 * site URL itself, the home page's no-slash form.
 *
 * @param {string} xml
 * @param {string} [prefix]
 */
export function hasSitemapEntry(xml, prefix) {
  const { DOMParser } = new JSDOM("").window;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return false;
  const root = doc.documentElement;
  if (root.localName !== "urlset") return false;
  const locs = [...root.getElementsByTagNameNS(SITEMAP_NS, "loc")];
  const home = prefix?.endsWith("/") ? prefix.slice(0, -1) : undefined;
  const inSite = (text) => text.startsWith(prefix ?? "") || text === home;
  return locs.length > 0 && locs.every((loc) => inSite(loc.textContent ?? ""));
}

/**
 * A root publish must carry the sitemap at the base path; verifyPrefix then
 * reads it back, because a build that lost `DOCS_SITE_URL` writes an empty one.
 * Other versions are noindex and need none.
 *
 * @param {{ files: { path: string }[] }} index - the parsed _publish.json
 * @param {{ root: boolean }} plan
 * @param {string} basePath - already through normalizeBasePath
 * @returns {{ ok: boolean; expected: string } | null} null for a non-root plan
 */
export function checkSitemap(index, plan, basePath) {
  if (!plan.root) return null;
  const expected = join(expectedPrefixes(plan, basePath).pagePrefix, "sitemap.xml");
  return { ok: index.files.some((file) => file.path === expected), expected };
}

/**
 * Read the prefix back and return one entry per check, each carrying the line
 * to print and, when it failed, what to say about it. Printing is left to the
 * caller so the whole read-back is reachable from a test.
 *
 * The prefix is asserted here, not in the CLI: this function is the only path
 * to the store, so nothing can reach a `get` with a prefix whose shape has not
 * been proven.
 *
 * @param {{ prefix: string; plan: object; basePath: string; token: string; blobGet?: typeof get }} input
 *   `blobGet` is the injection seam the tests use; production uses `@vercel/blob`'s `get`.
 */
export async function verifyPrefix({ prefix, plan, basePath, token, blobGet = get }) {
  assertArchivePrefix(prefix);
  const { pagePrefix, assetPrefix } = expectedPrefixes(plan, basePath);

  const read = async (key) => {
    // `get` fetches the object URL directly rather than through the SDK's API
    // path, so a refused read arrives as a plain error naming 429; the retry
    // helper recognises that shape too. Four reads per publish will rarely
    // trip the limit alone, but they run while sibling publishes upload.
    const result = await withBlobRetry(
      () => blobGet(`${prefix}/${key}`, { access: "private", useCache: false, token }),
      { key: `${prefix}/${key}` },
    );
    if (!result || !result.stream) return null;
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  };

  const indexBytes = await read("_publish.json");
  if (!indexBytes) {
    return {
      checks: [{ ok: false, error: "FAIL _publish.json is missing; the upload did not complete" }],
    };
  }
  const index = parsePublishIndex(indexBytes.toString("utf8"));
  const assets = checkAssetPrefix(index, assetPrefix);
  const checks = [
    {
      ok: assets.ok,
      line: `${assets.ok ? "ok  " : "FAIL"} ${assets.expected}* (build output under the expected asset prefix)`,
      error: assets.ok
        ? undefined
        : `no _publish.json entry starts with ${assets.expected}; this version's build output was laid out somewhere other than the prefix DOCS_BASE_PATH implies`,
    },
  ];
  const sitemap = checkSitemap(index, plan, basePath);
  if (sitemap) {
    checks.push({
      ok: sitemap.ok,
      line: `${sitemap.ok ? "ok  " : "FAIL"} ${sitemap.expected} (the mainline's sitemap)`,
      error: sitemap.ok
        ? undefined
        : `no _publish.json entry is ${sitemap.expected}; a root publish must carry the sitemap the site's robots.txt points crawlers at`,
    });
  }
  if (sitemap?.ok) {
    const body = await read(sitemap.expected);
    const listed = body !== null && hasSitemapEntry(body.toString("utf8"));
    checks.push({
      ok: listed,
      line: `${listed ? "ok  " : "FAIL"} ${sitemap.expected} (lists at least one page)`,
      error: listed
        ? undefined
        : `${sitemap.expected} has no <loc>; the build lost DOCS_SITE_URL, so the manifest must not point at ${prefix}`,
    });
  }
  const expected = new Map(index.files.map((f) => [f.path, f.sha256]));
  for (const key of [
    join(pagePrefix, "index.html"),
    join(assetPrefix, "api/search"),
    VERSION_REDIRECTS_KEY,
  ]) {
    const want = expected.get(key);
    const bytes = await read(key);
    const got = bytes ? createHash("sha256").update(bytes).digest("hex") : null;
    const ok = want !== undefined && got === want;
    checks.push({
      ok,
      line: `${ok ? "ok  " : "FAIL"} ${key}${ok ? "" : ` (indexed ${want ?? "no"}, read ${got ?? "nothing"})`}`,
    });
  }
  return { checks };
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
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
  const { checks } = await verifyPrefix({ prefix, plan, basePath, token });
  for (const check of checks) {
    if (check.line) console.log(check.line);
    if (!check.ok && check.error) console.error(check.error);
  }
  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`${failures} check(s) failed; the manifest must not point at ${prefix}`);
    process.exit(1);
  }
}
