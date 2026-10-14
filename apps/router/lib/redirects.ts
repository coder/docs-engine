import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";

/** A rule in `redirects.json`: coder.com's redirect shape, rooted at `/docs`. */
export type DocsRedirect = {
  source: string;
  destination: string;
} & ({ permanent: boolean; statusCode?: never } | { statusCode: number; permanent?: never });

const DOCS_ROOT = "/docs";
const RULE_FIELDS = new Set(["source", "destination", "permanent", "statusCode"]);

/** A matched rule: where it sends a path, and the status Next answers it with. */
export type RedirectTarget = { location: string; status: number };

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
 * trailing-slash form. A field or on-site query `redirectMatcher` would
 * ignore is refused, so the two never disagree.
 */
export function docsRedirects(rules: readonly DocsRedirect[], basePath: string): DocsRedirect[] {
  return rules.map((rule) => {
    const unknown = Object.keys(rule).filter((key) => !RULE_FIELDS.has(key));
    if (unknown.length > 0) {
      throw new Error(
        `docs redirect has an unsupported field (${unknown.join(", ")}): ${rule.source}`,
      );
    }
    const source = rebase(rule.source, basePath);
    if (source === null)
      throw new Error(`docs redirect source must start with ${DOCS_ROOT}/: ${rule.source}`);
    const absolute = /^https?:\/\//.test(rule.destination);
    const destination = absolute ? rule.destination : rebase(rule.destination, basePath);
    if (destination === null) {
      throw new Error(
        `docs redirect destination must be under ${DOCS_ROOT} or absolute: ${rule.destination}`,
      );
    }
    if (!absolute && destination.includes("?")) {
      throw new Error(`docs redirect destination must not carry a query: ${rule.destination}`);
    }
    return { ...rule, source, destination };
  });
}

/**
 * Where the first matching rule sends a path, matched and filled in by Next's
 * own matcher so it agrees with the `redirects` Next serves, with Next's
 * status for the rule; null when no rule matches. An on-site destination is a
 * path (with any fragment), an absolute one keeps its origin.
 */
export function redirectMatcher(
  compiled: readonly DocsRedirect[],
): (path: string) => RedirectTarget | null {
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
      return {
        location: `${origin}${parsedDestination.pathname}${parsedDestination.hash ?? ""}`,
        status: rule.statusCode ?? (rule.permanent ? 308 : 307),
      };
    }
    return null;
  };
}
