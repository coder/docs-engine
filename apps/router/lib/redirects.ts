import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";

/** A rule in `redirects.json`: coder.com's redirect shape, rooted at `/docs`. */
export type DocsRedirect = {
  source: string;
  destination: string;
} & ({ permanent: boolean; statusCode?: never } | { statusCode: number; permanent?: never });

const DOCS_ROOT = "/docs";

function rebase(path: string, basePath: string): string | null {
  if (path === DOCS_ROOT) return basePath || "/";
  if (path.startsWith(`${DOCS_ROOT}/`) || path.startsWith(`${DOCS_ROOT}#`)) {
    return `${basePath}${path.slice(DOCS_ROOT.length)}`;
  }
  return null;
}

/**
 * Next.js redirects for the router, from rules written against the `/docs`
 * root: `/docs` becomes the router's base path in sources and in on-site
 * destinations. Next already lets every redirect source match its
 * trailing-slash form.
 */
export function docsRedirects(rules: readonly DocsRedirect[], basePath: string): DocsRedirect[] {
  return rules.map((rule) => {
    const source = rebase(rule.source, basePath);
    if (source === null)
      throw new Error(`docs redirect source must start with ${DOCS_ROOT}/: ${rule.source}`);
    const destination = /^https?:\/\//.test(rule.destination)
      ? rule.destination
      : rebase(rule.destination, basePath);
    if (destination === null) {
      throw new Error(
        `docs redirect destination must be under ${DOCS_ROOT} or absolute: ${rule.destination}`,
      );
    }
    return { ...rule, source, destination };
  });
}

/**
 * Where the first matching rule sends a path, matched and filled in by Next's
 * own matcher so it agrees with the `redirects` Next serves; null when no
 * rule matches. An on-site destination is a path (with any fragment), an
 * absolute one keeps its origin.
 */
export function redirectMatcher(
  compiled: readonly DocsRedirect[],
): (path: string) => string | null {
  const matchers = compiled.map((rule) => ({
    rule,
    match: getPathMatch(rule.source, {
      strict: true,
      removeUnnamedParams: true,
      regexModifier: (regex) => modifyRouteRegex(regex),
    }),
  }));
  return (path) => {
    for (const { rule, match } of matchers) {
      const params = match(path);
      if (!params) continue;
      const { parsedDestination } = prepareDestination({
        appendParamsToQuery: false,
        destination: rule.destination,
        params,
        query: {},
      });
      const origin = parsedDestination.hostname
        ? `${parsedDestination.protocol}//${parsedDestination.hostname}`
        : "";
      return `${origin}${parsedDestination.pathname}${parsedDestination.hash ?? ""}`;
    }
    return null;
  };
}
