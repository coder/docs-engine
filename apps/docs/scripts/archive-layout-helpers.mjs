// Layout of a single-version export as the exact URL tree the router serves
// from the archive, plus the publish index the publisher uploads beside it.
const stripLeadingSlash = (value) => value.replace(/^\/+/, "");

// The plain-text channel, relative to whatever version prefix it sits under:
// the two index files and the directory of per-page markdown twins.
export const isPlainTextChannel = (rest) =>
  rest === "llms.txt" ||
  rest === "llms-full.txt" ||
  rest === "llms.mdx" ||
  rest.startsWith("llms.mdx/");

// The version prefix an exported path carries (`@2.36`), or "" for none.
const versionSegmentOf = (file) => {
  const first = file.split("/", 1)[0];
  return first.startsWith("@") ? first : "";
};

/**
 * The plain-text files a stitched export carries under the ROOT version's own
 * `@<id>` alias prefix, which nothing should serve from there.
 *
 * `createVersionedLlmsRoutes` generates that alias unconditionally, because
 * `output: "export"` refuses a dynamic route that emits no path and the
 * prefixed routes are otherwise empty in the `latest` pass. On the publisher
 * path `layoutPlan` already drops those copies; the stitch has no layout step,
 * so without this the stitched deployment grows an `@<latest>/` directory
 * holding a byte-identical duplicate of the root `llms.txt`, `llms-full.txt`,
 * and the root page's twin — beside page URLs under the same prefix that 404,
 * since the root version's pages are laid out at the root.
 *
 * @param {string[]} files - export-relative paths with forward slashes.
 * @param {string} latestId - the id of the version marked `latest`.
 * @returns {string[]} the paths to drop.
 */
export function aliasPlainTextPaths(files, latestId) {
  const prefix = `@${latestId}/`;
  return files.filter(
    (file) => file.startsWith(prefix) && isPlainTextChannel(file.slice(prefix.length)),
  );
}

/**
 * @param {{ basePath: string; assetPrefix: string | undefined; files: string[] }} input
 *   `files` are export-relative paths with forward slashes.
 * @returns {{ moves: { from: string; to: string }[]; dropped: string[] }}
 */
export function layoutPlan({ basePath, assetPrefix, files }) {
  const baseDir = stripLeadingSlash(basePath);
  const assetDir = stripLeadingSlash(assetPrefix ?? basePath);
  const prefixed = assetDir !== baseDir;
  // Where this build's own pages sit in the export: `@<id>` for an ordinary
  // version, the export root ("") for the one served at the site root.
  const pageSegment = prefixed ? stripLeadingSlash(assetDir.slice(baseDir.length)) : "";
  const join = (dir, file) => (dir ? `${dir}/${file}` : file);
  const dropped = [];
  const moves = [];
  for (const file of files) {
    const versionSegment = versionSegmentOf(file);
    const rest = versionSegment ? file.slice(versionSegment.length + 1) : file;
    // A static export refuses a dynamic route that generates nothing, so the
    // plain-text routes emit a path even in a build that compiled no such
    // version: a non-root build writes 404-bodied files at the export root, a
    // root build writes copies of its own files under its `@<id>` alias.
    // Neither is reachable through the router, so publishing them would only
    // add archive objects that answer 200 with `Not found` or duplicate a file
    // already served. Drop them here, where both prefixes are known.
    if (isPlainTextChannel(rest) && versionSegment !== pageSegment) {
      dropped.push(file);
      continue;
    }
    const isAsset = file === "_next" || file.startsWith("_next/") || file === "api/search";
    moves.push({ from: file, to: join(prefixed && isAsset ? assetDir : baseDir, file) });
  }
  const seen = new Set();
  for (const move of moves) {
    if (seen.has(move.to)) throw new Error(`two exported files collide at ${move.to}`);
    seen.add(move.to);
  }
  return { moves, dropped };
}

const TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  // The per-page markdown twins under `llms.mdx/` (`llms.txt` and
  // `llms-full.txt` are covered by `.txt` above). Every machine-readable
  // output compiled from the untrusted corpus is served as plain text, never
  // as HTML, and always with `nosniff`: refer to `app/llms.mdx/` and to the
  // "Security: the corpus is untrusted" section of
  // packages/docs-transforms/README.md.
  [".md", "text/markdown; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".xml", "application/xml"],
  [".webmanifest", "application/manifest+json"],
]);

/** The content type an object is uploaded and served with. */
export function contentTypeFor(path) {
  if (path === "api/search" || path.endsWith("/api/search"))
    return "application/json; charset=utf-8";
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const ext = dot > slash ? path.slice(dot).toLowerCase() : "";
  return TYPES.get(ext) ?? "application/octet-stream";
}

/**
 * The layout step trusts that the sync it just ran produced exactly one
 * version's content. If Turborepo strips the single-version environment and
 * sync falls back to the multi-version fixture corpus, the slug manifest
 * carries more keys than the one version being published — this throws
 * instead of laying that corpus out and publishing it as the requested
 * version.
 *
 * @param {Record<string, unknown>} slugManifest - parsed slug-manifest.json
 * @param {string} versionId - the DOCS_VERSION_ID this build is publishing
 */
export function assertSingleVersionSynced(slugManifest, versionId) {
  const keys = Object.keys(slugManifest);
  if (keys.length !== 1 || keys[0] !== versionId) {
    throw new Error(
      `archive-layout: expected the sync to have produced exactly one version (${versionId}), found ${JSON.stringify(keys)}; refusing to publish the wrong corpus`,
    );
  }
}

/** `_publish.json`: what a prefix contains, so a read-back can prove it. */
export function buildPublishIndex({ engine, entries }) {
  if (!/^[0-9a-f]{40}$/.test(engine)) throw new Error(`engine must be a 40-hex commit: ${engine}`);
  return {
    version: 1,
    engine,
    // `contentType` is advisory and nothing consumes it. The upload recomputes
    // the type from each object's own key with `contentTypeFor`, the function
    // just above, precisely because this index is written by the build job
    // that compiles untrusted coder/coder content. It stays in the index as a
    // description of what was laid out; treating it as authoritative anywhere
    // would hand that job the response header again.
    files: entries.map(({ path, sha256, bytes }) => ({
      path,
      sha256,
      bytes,
      contentType: contentTypeFor(path),
    })),
  };
}
