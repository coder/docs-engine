// One definition of "this path segment could address something outside the
// prefix it sits under", for every place that accepts or builds an archive
// path: the router's request paths, the router's base path, and the
// single-version build's DOCS_BASE_PATH.
//
// It lives in one module on purpose. The same predicate previously existed as
// three copies under two different names, and a security predicate that is
// copied is a security predicate that eventually disagrees with itself: the
// copy that is not updated silently widens what the archive will serve.
//
// This module deliberately imports nothing. `apps/docs/next.config.mjs` reaches
// it through `single-version.mjs`, so it is exported as its own subpath and
// must stay free of the manifest package's other dependencies.

/** `.` or `..`: resolved away by anything that treats a key as a filesystem path. */
const RELATIVE_SEGMENT = /^\.\.?$/;

/**
 * A dot or separator the segment carries in escaped form. A downstream
 * object-store gateway that percent-decodes and then resolves dot segments —
 * unlike this router, and unlike the WHATWG URL parser a request has already
 * been through — would turn any of these back into a traversal.
 */
const ESCAPED_SEPARATOR = /%2e|%2f|%5c/i;

/**
 * A literal backslash, rejected alongside its `%5c` spelling. Nothing has to
 * decode anything for a consumer that treats `\` as a separator to read it as
 * one, so checking only the encoded form left the plain one walking through.
 */
const LITERAL_BACKSLASH = /\\/;

/**
 * Whether a single path segment could escape its prefix. Applied to request
 * paths, where a percent sign can be legitimate: a page at `/50%off/` arrives
 * as the segment `50%25off`, so `%25` is not rejected here. Configured base
 * paths are held to the stricter rule in `normalizeConfiguredBasePath`.
 */
export function isUnsafePathSegment(segment: string): boolean {
  return (
    RELATIVE_SEGMENT.test(segment) ||
    ESCAPED_SEPARATOR.test(segment) ||
    LITERAL_BACKSLASH.test(segment)
  );
}

/** Whether any segment of a `/`-separated path is unsafe by the rule above. */
export function hasUnsafePathSegment(pathname: string): boolean {
  return pathname.split("/").some(isUnsafePathSegment);
}

/**
 * What a configured base-path segment may contain. Base paths are operator
 * configuration rather than reader input, and every real one is a plain slug
 * (`beta-docs`, `docs.beta`, `v2`), so this is an allowlist instead of a list
 * of known escapes. That closes the spellings a denylist cannot enumerate:
 * double encoding (`%252e` decodes to `%2e` and then to `.`), overlong forms
 * (`%c0%ae`), and anything a future gateway normalizes that nobody has thought
 * of yet. A percent sign has no legitimate use in a base path, so none is
 * allowed and the whole re-encoding family goes with it.
 */
const BASE_PATH_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Validate a configured base path: empty, or a leading slash followed by
 * non-empty, non-traversing, plain segments, with no trailing slash, query, or
 * fragment. Returns the path without its trailing slash.
 *
 * Throws on anything else, so a misconfigured deployment fails where it is
 * configured rather than routing every request to null or joining a key
 * outside the prefix it is supposed to sit under.
 *
 * @param value the configured path, for example `/beta-docs`
 * @param label what to call it in an error, for example `DOCS_BASE_PATH`
 */
export function normalizeConfiguredBasePath(value: string | undefined, label: string): string {
  if (value === undefined || value === "") return "";
  if (!value.startsWith("/")) throw new Error(`${label} needs a leading slash: ${value}`);
  if (/[?#]/.test(value)) throw new Error(`${label} cannot carry a query or fragment: ${value}`);
  const trimmed = value.endsWith("/") ? value.slice(0, -1) : value;
  for (const segment of trimmed.slice(1).split("/")) {
    if (segment === "") throw new Error(`${label} has an empty segment: ${value}`);
    // The traversal check runs first so its message names the actual fault;
    // the allowlist below is the backstop for everything else.
    if (isUnsafePathSegment(segment)) throw new Error(`${label} has a traversal segment: ${value}`);
    if (!BASE_PATH_SEGMENT.test(segment)) {
      throw new Error(`${label} has a segment outside [A-Za-z0-9._-]: ${value}`);
    }
  }
  return trimmed;
}

/**
 * The origin of `DOCS_SITE_URL`, after checking that its path is
 * `DOCS_BASE_PATH`. Both describe where the site is served, and the publisher
 * reads them separately, so this is the one place they are compared.
 *
 * Throws when the URL is unset, is not plain `https`, carries credentials, a
 * query or a fragment, or names a path other than the base path, both paths
 * normalised by `normalizeConfiguredBasePath`.
 */
export function siteOriginFor(siteUrl: string | undefined, basePath: string | undefined): string {
  if (!siteUrl) throw new Error("DOCS_SITE_URL must be set");
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    throw new Error(`DOCS_SITE_URL is not an absolute URL: ${siteUrl}`);
  }
  if (url.protocol !== "https:") throw new Error(`DOCS_SITE_URL must use https: ${siteUrl}`);
  if (url.username || url.password) {
    throw new Error("DOCS_SITE_URL cannot carry credentials");
  }
  if (url.search || url.hash || /[?#]/.test(siteUrl)) {
    throw new Error(`DOCS_SITE_URL cannot carry a query or fragment: ${siteUrl}`);
  }
  const sitePath = normalizeConfiguredBasePath(
    url.pathname === "/" ? "" : url.pathname,
    "DOCS_SITE_URL path",
  );
  const base = normalizeConfiguredBasePath(basePath, "DOCS_BASE_PATH");
  if (sitePath !== base) {
    throw new Error(
      `DOCS_SITE_URL path ${sitePath || "/"} does not match DOCS_BASE_PATH ${base || "(empty)"}`,
    );
  }
  return url.origin;
}
