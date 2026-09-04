// Layout of a single-version export as the exact URL tree the router serves
// from the archive, plus the publish index the publisher uploads beside it.
const stripLeadingSlash = (value) => value.replace(/^\/+/, "");

/**
 * @param {{ basePath: string; assetPrefix: string | undefined; files: string[] }} input
 *   `files` are export-relative paths with forward slashes.
 * @returns {{ moves: { from: string; to: string }[] }}
 */
export function layoutPlan({ basePath, assetPrefix, files }) {
  const baseDir = stripLeadingSlash(basePath);
  const assetDir = stripLeadingSlash(assetPrefix ?? basePath);
  const prefixed = assetDir !== baseDir;
  const join = (dir, file) => (dir ? `${dir}/${file}` : file);
  const moves = files.map((file) => {
    const isAsset = file === "_next" || file.startsWith("_next/") || file === "api/search";
    return { from: file, to: join(prefixed && isAsset ? assetDir : baseDir, file) };
  });
  const seen = new Set();
  for (const move of moves) {
    if (seen.has(move.to)) throw new Error(`two exported files collide at ${move.to}`);
    seen.add(move.to);
  }
  return { moves };
}

const TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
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
  if (path === "api/search" || path.endsWith("/api/search")) return "application/json; charset=utf-8";
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const ext = dot > slash ? path.slice(dot).toLowerCase() : "";
  return TYPES.get(ext) ?? "application/octet-stream";
}

/** `_publish.json`: what a prefix contains, so a read-back can prove it. */
export function buildPublishIndex({ engine, entries }) {
  if (!/^[0-9a-f]{40}$/.test(engine)) throw new Error(`engine must be a 40-hex commit: ${engine}`);
  return {
    version: 1,
    engine,
    files: entries.map(({ path, sha256, bytes }) => ({ path, sha256, bytes, contentType: contentTypeFor(path) })),
  };
}
