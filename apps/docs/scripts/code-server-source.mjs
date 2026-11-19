// The code-server docs, synced as a second source into the latest version's
// code-server/ subtree. Pure helpers, unit tested, used by sync-docs.mjs.

export const CODE_SERVER_ROUTE = "code-server";

// The URLs the code-server docs link to themselves by, longest first.
const SELF_URLS = [
  `https://coder.com/docs/${CODE_SERVER_ROUTE}/latest`,
  `https://coder.com/docs/${CODE_SERVER_ROUTE}`,
];

const DEFAULT_REPO = "https://github.com/coder/code-server";

/**
 * The code-server source from DOCS_CODE_SERVER_ROOT (its docs/ tree on disk),
 * or undefined when that is unset. DOCS_CODE_SERVER_REF names the ref the
 * checkout is at, for the source links; it defaults to main.
 * @param {Record<string, string | undefined>} env
 */
export function codeServerFromEnv(env) {
  const docsRoot = env.DOCS_CODE_SERVER_ROOT;
  if (!docsRoot) return undefined;
  const ref = env.DOCS_CODE_SERVER_REF || "main";
  if (!/^[\w./-]+$/.test(ref)) {
    throw new Error(`DOCS_CODE_SERVER_REF is not a plain ref name: ${JSON.stringify(ref)}`);
  }
  return { docsRoot, ref, repo: env.DOCS_CODE_SERVER_REPO || DEFAULT_REPO };
}

/** The syncDocSource options that differ from the Coder corpus's for the code-server tree. */
export function codeServerSyncOptions() {
  return {
    baseUrl: `/${CODE_SERVER_ROUTE}`,
    nestFromManifest: true,
    selfUrlPrefixes: SELF_URLS,
  };
}

/** Routes of the Coder corpus that the code-server tree owns, for its sync's reserved check. */
export const CODER_EXTRA_RESERVED_ROUTES = [CODE_SERVER_ROUTE];

/**
 * Page routes of the code-server sync (relative to its own base URL) as the
 * routes they have in the version that holds them.
 * @param {readonly string[]} routes
 */
export function codeServerRoutes(routes) {
  return routes.map((route) =>
    route === "" ? CODE_SERVER_ROUTE : `${CODE_SERVER_ROUTE}/${route}`,
  );
}

/**
 * A map keyed by the code-server sync's routes, rekeyed to the routes the
 * version holds them at.
 * @template T
 * @param {Record<string, T>} byRoute
 * @returns {Record<string, T>}
 */
export function codeServerRouteMap(byRoute) {
  return Object.fromEntries(
    Object.entries(byRoute).map(([route, value]) => [codeServerRoutes([route])[0], value]),
  );
}
