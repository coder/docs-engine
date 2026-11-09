// Shared by the publisher's uploads and the router's path check (`couldBeArchiveObject`).
const TYPES: ReadonlyMap<string, string> = new Map([
  [".html", "text/html; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  // The per-page markdown twins (`llms.txt` and `llms-full.txt` are covered
  // by `.txt` above). Every machine-readable output compiled from the
  // untrusted corpus is served as plain text, never as HTML, and always with
  // `nosniff`: refer to `app/llms.mdx/` and to the "Security: the corpus is
  // untrusted" section of packages/docs-transforms/README.md.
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
  [".avif", "image/avif"],
  [".ico", "image/x-icon"],
  // The corpus's screencasts, shipped like images by the sync
  // (VIDEO_EXTENSIONS in @coder/docs-config). Served as octet-stream, Safari
  // refuses to play them and no browser can seek; the real type also lets
  // the store answer range requests as video.
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".mov", "video/quicktime"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".xml", "application/xml; charset=utf-8"],
  [".webmanifest", "application/manifest+json"],
  // The semantic search's int8 tables (semantic-index.mjs), read with fetch().arrayBuffer().
  [".i8", "application/octet-stream"],
]);

/** Every extension an archive object can carry, lowercase and dot-prefixed. */
export const ARCHIVE_EXTENSIONS: ReadonlySet<string> = new Set(TYPES.keys());

/** The content type an object is uploaded and served with. */
export function contentTypeFor(objectPath: string): string {
  if (objectPath === "api/search" || objectPath.endsWith("/api/search"))
    return "application/json; charset=utf-8";
  const dot = objectPath.lastIndexOf(".");
  const slash = objectPath.lastIndexOf("/");
  const ext = dot > slash ? objectPath.slice(dot).toLowerCase() : "";
  return TYPES.get(ext) ?? "application/octet-stream";
}
