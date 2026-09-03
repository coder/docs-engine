// Pure helpers for scripts/build-output.mjs, split out so the generated
// Build Output API config can be unit tested without a built export.

/**
 * Translate one vercel.json `headers` entry into a Build Output route.
 * vercel.json sources are path patterns like `/(.*)`; routes take anchored
 * regular expressions, and `continue: true` lets matching go on to the
 * filesystem phase so the headers attach to whatever is finally served.
 *
 * @param {{ source: string, headers: Array<{ key: string, value: string }> }} entry
 * @returns {{ src: string, headers: Record<string, string>, continue: true }}
 */
function headerRoute(entry) {
  return {
    src: `^${entry.source}$`,
    headers: Object.fromEntries(entry.headers.map((header) => [header.key, header.value])),
    continue: true,
  };
}

/**
 * The Build Output API v3 `config.json` for a Next.js static export built
 * with `trailingSlash: true`: the app's security headers on every response,
 * directory index resolution after a filesystem miss, a redirect that gives
 * extensionless paths their trailing slash (checked only once the
 * filesystem has already missed, so a real extensionless static file, such
 * as the exported search index, is served untouched instead of being
 * redirected to a path that doesn't exist), and the exported 404 page for
 * anything else.
 *
 * @param {{ headers?: Array<{ source: string, headers: Array<{ key: string, value: string }> }>, staticFiles: string[] }} input
 *   `staticFiles` are POSIX paths relative to the static root.
 * @returns {{ version: 3, routes: object[], overrides: Record<string, { contentType?: string }> }}
 */
export function buildOutputConfig({ headers = [], staticFiles }) {
  const routes = [
    ...headers.map(headerRoute),
    { handle: "filesystem" },
    { src: "^/$", dest: "/index.html", check: true },
    { src: "^/(.+)/$", dest: "/$1/index.html", check: true },
    { src: "^/((?:[^/]+/)*[^/.]+)$", headers: { Location: "/$1/" }, status: 308 },
  ];
  if (staticFiles.includes("404.html")) {
    routes.push({ handle: "error" }, { src: "^.*$", dest: "/404.html", status: 404 });
  }
  return { version: 3, routes, overrides: staticOverrides(staticFiles) };
}

/**
 * `overrides` for files Vercel cannot type from their extension. The static
 * search index is exported as the extensionless file `api/search`; without a
 * content type the client would receive `application/octet-stream`.
 *
 * @param {string[]} staticFiles - POSIX paths relative to the static root
 * @returns {Record<string, { contentType?: string }>}
 */
export function staticOverrides(staticFiles) {
  return staticFiles.includes("api/search")
    ? { "api/search": { contentType: "application/json" } }
    : {};
}
