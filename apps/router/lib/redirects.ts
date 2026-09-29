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
