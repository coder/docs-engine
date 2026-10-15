import { isAllowedExternalRedirect } from "@coder/docs-manifest";
import { SHORT_LIVED, setCacheRule } from "./archive";

/**
 * The router's own pages, as plain HTML: a route handler cannot render a React
 * tree (`react-dom/server` throws under the server-components condition route
 * handlers are bundled with), and the catch-all handler owns every path, so
 * `app/not-found.tsx` and `app/page.tsx` would never be reached anyway. Both
 * pages are unindexable and deliberately unstyled beyond the layout the React
 * pages had.
 */
function htmlDocument(body: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    "<title>Coder docs</title>",
    "</head>",
    '<body style="font-family: system-ui, sans-serif; margin: 4rem auto; max-width: 40rem; padding: 0 1rem">',
    `<main>${body}</main>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

const NOT_FOUND = htmlDocument(
  "<h1>Version not found</h1>\n<p>This version of the documentation is not published. The list of versions is at /versions.json.</p>",
);
const PLACEHOLDER = htmlDocument(
  "<h1>Coder docs</h1>\n<p>No mainline version is published yet.</p>",
);

/** The pages run no script and load nothing; the one style is an inline attribute. */
export const FALLBACK_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'";

function htmlHeaders(cacheControl: string): Headers {
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "x-content-type-options": "nosniff",
    "content-security-policy": FALLBACK_CSP,
  });
  return setCacheRule(headers, cacheControl);
}

/**
 * An unknown version, an archive miss, or a path the router will not resolve
 * against the store. Cached like a page: a version published after a 404 was
 * cached appears within the same minute the manifest cache already imposes.
 */
export function notFoundResponse(): Response {
  return new Response(NOT_FOUND, { status: 404, headers: htmlHeaders(SHORT_LIVED) });
}

/**
 * A redirect to a path on this site, a 301 unless told otherwise. The
 * `Location` is path-absolute, so the reader stays on the host they asked
 * (coder.com, in front of the router) and no request header can choose another. Cached like a page, so a
 * reader's browser revalidates rather than keeping it forever.
 */
export function redirectResponse(location: string, status = 301): Response {
  // Only the path can move the host; a query may carry `\` or `//` as it came.
  const [path = ""] = location.split("?", 1);
  // Browsers strip tabs and newlines from a `Location`, so `/\t/host` would read as `//host`.
  const hasControlOrSpace = [...path].some((c) => c <= " " || c === "\x7f");
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || hasControlOrSpace) {
    throw new Error(`redirect target must be a path on this site: ${location}`);
  }
  const headers = setCacheRule(new Headers({ location }), SHORT_LIVED);
  return new Response(null, { status, headers });
}

/**
 * A redirect to an external URL a version's rules may name (`https://github.com/coder/` or
 * `https://coder.com/`), the one place a `Location` leaves this site; anything else throws.
 */
export function externalRedirectResponse(url: string, status: number): Response {
  if (!isAllowedExternalRedirect(url)) {
    throw new Error(`redirect target is not an allowed external URL: ${url}`);
  }
  return new Response(null, {
    status,
    headers: setCacheRule(new Headers({ location: url }), SHORT_LIVED),
  });
}

/** The root before any mainline is published. */
export function placeholderResponse(): Response {
  return new Response(PLACEHOLDER, { status: 200, headers: htmlHeaders(SHORT_LIVED) });
}

/**
 * A manifest or store outage: one plain-text 503 for every path, never
 * cached, so the site comes back the moment the store does.
 */
export function unavailableResponse(): Response {
  return new Response("Documentation is temporarily unavailable.", {
    status: 503,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}
