// Pure helpers for scripts/build-output.mjs, split out so the generated
// Build Output API config can be unit tested without a built export.

/**
 * Translate one vercel.json `headers` entry into a Build Output route.
 * Only the plain `(.*)`-style sources this app's vercel.json uses are
 * accepted, not the full path-to-regexp syntax vercel.json allows elsewhere
 * (`:param` segments) or the `has`/`missing` conditions an entry may carry:
 * an unrecognized key or a `:` in `source` throws rather than silently
 * dropping a condition or emitting a broken pattern.
 * The source is wrapped in `^…$` and compiled with `new RegExp` once so an
 * invalid pattern throws at build time too.
 * The source is used as a regular expression as-is, so an unescaped dot,
 * as in `/(.*).svg`, matches any character rather than a literal dot; that
 * only widens the match versus vercel.json's own semantics, which is a
 * safe-side drift.
 *
 * @param {{ source: string, headers: Array<{ key: string, value: string }> }} entry
 * @returns {{ src: string, headers: Record<string, string>, continue: true }}
 * @throws {Error} if `entry` carries a key other than `source`/`headers`, if
 *   `source` contains `:`, or if the resulting pattern is not a valid
 *   regular expression.
 */
function headerRoute(entry) {
  const extraKeys = Object.keys(entry).filter((key) => key !== "source" && key !== "headers");
  if (extraKeys.length > 0) {
    throw new Error(
      `headerRoute: unsupported key(s) ${extraKeys.join(", ")} on vercel.json headers source "${entry.source}"`,
    );
  }
  if (entry.source.includes(":")) {
    throw new Error(
      `headerRoute: source "${entry.source}" uses path-to-regexp syntax, which this build step does not translate`,
    );
  }
  const src = `^${entry.source}$`;
  new RegExp(src); // throws here, at build time, if the source is not a valid regular expression
  return {
    src,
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
