import type { DocVersion } from "@coder/docs-config";
import { isVersionShapedSegment, versionUrlPrefix } from "@coder/docs-manifest/version-segment";
import type { VersionSwitcherOption } from "@coder/docs-ui";

/**
 * Pure URL logic for multi-version docs routing. The engine renders every
 * version from one catch-all route: the mainline (`latest`) version is served at
 * the site root with no prefix, and every other version lives under the prefix
 * `versionUrlPrefix` in `@coder/docs-manifest` gives it: `v2.38` for a line,
 * `@v2.38.1` for a tag, `@main` for main, and `@<id>` for any other build id. A
 * branch id may contain a slash (`nick/my-branch`), which stays a real path
 * separator so the URL is `/@nick/my-branch/...` rather than a percent-encoded
 * segment.
 */

/**
 * Normalize a `basePath` accepted by `versionHref`, `switchHref`, and
 * `versionSwitcherOptions`: `undefined` or `""` collapses to `""` (today's
 * unprefixed root-absolute hrefs), and one trailing slash is stripped
 * (`"/docs/"` -> `"/docs"`) so callers can pass either form without producing a
 * double slash. Throws when the (post-strip) value is non-empty and either
 * doesn't start with `"/"` (`"docs"`) or contains `"//"`, `"?"`, or `"#"` — a
 * `basePath` is a plain path prefix, not a URL, and those would silently break
 * the hrefs built from it (an unrooted segment, an accidental extra slash, or a
 * query/fragment baked into every link).
 *
 * These three functions cover only the version-switcher's own links (plain
 * `<a href>`, per `basePath`'s docs on `versionHref`); loader-driven navigation
 * (sidebar tree, breadcrumbs, prev/next) uses `next/link` and relies on the
 * host's own Next `basePath` config instead.
 */
export function normalizeBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath === "") return "";
  const stripped = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  if (stripped === "") return "";
  if (
    !stripped.startsWith("/") ||
    stripped.includes("//") ||
    stripped.includes("?") ||
    stripped.includes("#")
  ) {
    throw new Error(
      `basePath must be empty or start with "/" and contain no "//", "?", or "#" segments (got ${JSON.stringify(basePath)})`,
    );
  }
  return stripped;
}

/**
 * The URL prefix segments a version lives under: `[]` for the mainline
 * (`latest`) version, otherwise its `versionUrlPrefix` split on `/` (so a
 * slashed branch id spans multiple segments).
 */
export function versionPrefix(version: DocVersion): string[] {
  if (version.latest) return [];
  return versionUrlPrefix(version.id).split("/");
}

/**
 * The root-absolute URL for a page slug within a version (prefix + slug),
 * prefixed with `basePath` (no trailing slash, e.g. `/embed`; normalized via
 * `normalizeBasePath`, which also accepts a trailing slash) when the site is
 * mounted under a base path instead of the origin root. Defaults to `""`
 * (today's unprefixed root-absolute hrefs).
 *
 * This `basePath` argument only ever reaches the version-switcher's own links
 * (plain `<a href>`, built through `switchHref`/`versionSwitcherOptions`).
 * Loader-driven navigation (sidebar tree, breadcrumbs, prev/next) uses
 * `next/link`, which applies Next's own `basePath` config instead — nothing
 * here forwards it there, so a host with a Next `basePath` still needs to pass
 * this argument to the version switcher and configure `next.config`
 * separately.
 */
export function versionHref(version: DocVersion, slug: string[] = [], basePath?: string): string {
  const base = normalizeBasePath(basePath);
  const rest = [...versionPrefix(version), ...slug].join("/");
  return rest === "" ? base || "/" : `${base}/${rest}`;
}

/**
 * The `baseUrl` a version's Fumadocs `loader()` source must use so its page URLs
 * and relative links carry the version prefix. Equal to the version's home URL.
 *
 * Takes no `basePath`, on purpose: this `baseUrl` feeds Fumadocs' `loader()`,
 * whose page URLs and relative links are consumed as `next/link` targets —
 * Next applies its own `basePath` config to those, so baking one in here would
 * double it up. A manual `basePath` exists only on `versionHref` /
 * `switchHref` / `versionSwitcherOptions`, for the version switcher's plain
 * anchors, which Next's `basePath` config does not touch.
 */
export function versionBaseUrl(version: DocVersion): string {
  return versionHref(version);
}

/** A catch-all slug resolved to its version and the page slug within it. */
export interface ResolvedSlug {
  version: DocVersion;
  slug: string[];
}

// Next.js URL-encodes dynamic route params during static generation, so a
// prerendered page receives ["%40v2.36.4", ...] for the /@v2.36.4 prefix even though
// generateStaticParams emitted "@v2.36.4" raw. A malformed sequence stays as-is,
// and so does one whose decoded form contains "/": an encoded slash (%2F) must
// not smuggle a path separator into version matching, where it would alias
// every versioned page at extra URLs in `mode: "server"`.
function decodeSegment(segment: string): string {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes("/") ? segment : decoded;
  } catch {
    return segment;
  }
}

/**
 * Resolve a catch-all slug to its version and the page slug within it. A slug
 * whose leading segments are a non-mainline version's prefix resolves to that
 * version, longest prefix first, so a branch id with a slash matches across
 * segments. A slug whose first segment is not in version position (see
 * `isVersionShapedSegment`) is the mainline (`latest`) version at the site
 * root. Returns undefined for a version-shaped first segment that matches no
 * prefix, which includes the mainline's own `v<id>` alias and beta's old
 * `@<id>` forms: the router serves those, this build does not emit them.
 * Segments are URL-decoded before matching, since Next passes prerendered
 * params percent-encoded ("@" arrives as "%40").
 */
export function resolveSlug(
  versions: DocVersion[],
  rawSlug: string[] = [],
): ResolvedSlug | undefined {
  const slug = rawSlug.map(decodeSegment);
  const first = slug[0];
  if (first === undefined || !isVersionShapedSegment(first)) {
    const mainline = versions.find((version) => version.latest);
    return mainline ? { version: mainline, slug } : undefined;
  }
  let match: ResolvedSlug | undefined;
  let matched = 0;
  for (const version of versions) {
    if (version.latest) continue;
    const prefix = versionPrefix(version);
    if (prefix.length <= matched || prefix.length > slug.length) continue;
    if (prefix.every((segment, index) => slug[index] === segment)) {
      match = { version, slug: slug.slice(prefix.length) };
      matched = prefix.length;
    }
  }
  return match;
}

/**
 * Build the static params for every version's pages, each prefixed with its URL
 * prefix. `pageSlugs(version)` yields that version's page slugs (typically from
 * its source's `generateParams()`). Throws when two versions produce the same
 * route (overlapping ids like `nick` and `nick/my-branch`): longest-first
 * matching in `resolveSlug` would silently serve one version's content for the
 * other's URL, so the collision fails the build loudly instead.
 */
export function versionStaticParams(
  versions: DocVersion[],
  pageSlugs: (version: DocVersion) => string[][],
): { slug: string[] }[] {
  const params: { slug: string[] }[] = [];
  const routeOwners = new Map<string, string>();
  for (const version of versions) {
    const prefix = versionPrefix(version);
    for (const slug of pageSlugs(version)) {
      const full = [...prefix, ...slug];
      const route = full.join("/");
      const owner = routeOwners.get(route);
      if (owner !== undefined && owner !== version.id) {
        throw new Error(
          `versions "${owner}" and "${version.id}" both produce the route "/${route}"; version ids must not overlap`,
        );
      }
      routeOwners.set(route, version.id);
      params.push({ slug: full });
    }
  }
  return params;
}

/**
 * Resolve where switching to `target` lands from the current page: the same page
 * slug in the target version if it has that page, otherwise the target's home.
 * `targetHasSlug` reports whether the target holds a given page slug.
 * `basePath` is normalized via `normalizeBasePath` and forwarded to
 * `versionHref` (refer to its docstring — it prefixes only this
 * version-switcher link, not loader-generated navigation); defaults to `""`.
 */
export function switchHref(
  target: DocVersion,
  currentSlug: string[],
  targetHasSlug: (slug: string[]) => boolean,
  basePath?: string,
): string {
  const base = normalizeBasePath(basePath);
  if (currentSlug.length > 0 && targetHasSlug(currentSlug)) {
    return versionHref(target, currentSlug, base);
  }
  return versionHref(target, [], base);
}

/**
 * Build the version-switcher options: the visible versions (hidden excluded),
 * each linking to the equivalent page in that version (same slug when present,
 * else its home), with the active version flagged `current`. `hasSlug` reports
 * whether a version holds a page slug; passing one that always returns false
 * makes every switch land on the target's home. `basePath` (no trailing
 * slash, e.g. `/embed`; normalized via `normalizeBasePath`) is prefixed onto
 * every generated href — these version-switcher links only, refer to
 * `versionHref`'s docstring — for a site mounted under a base path instead of
 * the origin root; defaults to `""` (today's unprefixed root-absolute hrefs).
 */
export function versionSwitcherOptions(
  versions: DocVersion[],
  currentVersionId: string,
  currentSlug: string[],
  hasSlug: (version: DocVersion, slug: string[]) => boolean,
  basePath?: string,
): VersionSwitcherOption[] {
  const base = normalizeBasePath(basePath);
  return versions
    .filter((version) => !version.hidden)
    .map((version) => {
      const option: VersionSwitcherOption = {
        id: version.id,
        label: version.label,
        href: switchHref(version, currentSlug, (slug) => hasSlug(version, slug), base),
        current: version.id === currentVersionId,
      };
      if (version.channel) option.channel = version.channel;
      return option;
    });
}

/**
 * A page's link as the export serves it: `base` and the loader's URL, in the
 * form the host's Next `trailingSlash` setting serves without a 308. The
 * offline export keeps the slash (the default); the public site drops it.
 */
export function pageHref(base: string, url: string, trailingSlash = true): string {
  const href = `${base}${url}`;
  if (trailingSlash) return href.endsWith("/") ? href : `${href}/`;
  return href.length > 1 && href.endsWith("/") ? href.slice(0, -1) : href;
}
