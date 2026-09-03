import type { DocVersion } from "@coder/docs-config";
import type { VersionSwitcherOption } from "@coder/docs-ui";

/**
 * Pure URL logic for multi-version docs routing. The engine renders every
 * version from one catch-all route: the mainline (`latest`) version is served at
 * the site root with no prefix, and every other version lives under an
 * `@`-prefixed segment built from its id. A version id may contain a slash (a
 * branch like `nick/my-branch`), which stays a real path separator so the URL is
 * `/@nick/my-branch/...` rather than a percent-encoded segment.
 */

const VERSION_SIGIL = "@";

/**
 * The URL prefix segments a version lives under: `[]` for the mainline
 * (`latest`) version, otherwise `@<id>` split on `/` (so a slashed branch id
 * spans multiple segments).
 */
export function versionPrefix(version: DocVersion): string[] {
  if (version.latest) return [];
  return `${VERSION_SIGIL}${version.id}`.split("/");
}

/**
 * The root-absolute URL for a page slug within a version (prefix + slug),
 * prefixed with `basePath` (no trailing slash, e.g. `/embed`) when the site is
 * mounted under a base path instead of the origin root. Defaults to `""`
 * (today's unprefixed root-absolute hrefs).
 */
export function versionHref(version: DocVersion, slug: string[] = [], basePath = ""): string {
  return `${basePath}/${[...versionPrefix(version), ...slug].join("/")}`;
}

/**
 * The `baseUrl` a version's Fumadocs `loader()` source must use so its page URLs
 * and relative links carry the version prefix. Equal to the version's home URL.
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
// prerendered page receives ["%402.36", ...] for the /@2.36 prefix even though
// generateStaticParams emitted "@2.36" raw. A malformed sequence stays as-is,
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
 * whose first segment starts with `@` is versioned: the leading segments are
 * matched longest-first against the known non-mainline version ids, so a branch
 * id with a slash matches across segments. A slug with no `@` prefix is the
 * mainline (`latest`) version at the site root. Returns undefined when an
 * `@`-prefixed slug matches no version (including an `@`-aliased mainline, which
 * has no such URL). Segments are URL-decoded before matching, since Next passes
 * prerendered params percent-encoded ("@" arrives as "%40").
 */
export function resolveSlug(
  versions: DocVersion[],
  rawSlug: string[] = [],
): ResolvedSlug | undefined {
  const slug = rawSlug.map(decodeSegment);
  const first = slug[0];
  if (first === undefined || !first.startsWith(VERSION_SIGIL)) {
    const mainline = versions.find((version) => version.latest);
    return mainline ? { version: mainline, slug } : undefined;
  }
  const candidate = [first.slice(VERSION_SIGIL.length), ...slug.slice(1)];
  for (let length = candidate.length; length >= 1; length--) {
    const id = candidate.slice(0, length).join("/");
    const match = versions.find((version) => !version.latest && version.id === id);
    if (match) return { version: match, slug: slug.slice(length) };
  }
  return undefined;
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
 * `basePath` is forwarded to `versionHref` (refer to its docstring); defaults
 * to `""`.
 */
export function switchHref(
  target: DocVersion,
  currentSlug: string[],
  targetHasSlug: (slug: string[]) => boolean,
  basePath = "",
): string {
  if (currentSlug.length > 0 && targetHasSlug(currentSlug)) {
    return versionHref(target, currentSlug, basePath);
  }
  return versionHref(target, [], basePath);
}

/**
 * Build the version-switcher options: the visible versions (hidden excluded),
 * each linking to the equivalent page in that version (same slug when present,
 * else its home), with the active version flagged `current`. `hasSlug` reports
 * whether a version holds a page slug; passing one that always returns false
 * makes every switch land on the target's home. `basePath` (no trailing
 * slash, e.g. `/embed`) is prefixed onto every generated href, for a site
 * mounted under a base path instead of the origin root; defaults to `""`
 * (today's unprefixed root-absolute hrefs).
 */
export function versionSwitcherOptions(
  versions: DocVersion[],
  currentVersionId: string,
  currentSlug: string[],
  hasSlug: (version: DocVersion, slug: string[]) => boolean,
  basePath = "",
): VersionSwitcherOption[] {
  return versions
    .filter((version) => !version.hidden)
    .map((version) => {
      const option: VersionSwitcherOption = {
        id: version.id,
        label: version.label,
        href: switchHref(version, currentSlug, (slug) => hasSlug(version, slug), basePath),
        current: version.id === currentVersionId,
      };
      if (version.channel) option.channel = version.channel;
      return option;
    });
}
