import { type ManifestReader, normalizeRouterBasePath, resolveRoute } from "@coder/docs-manifest";
import { type Getter, isArchiveDeployment, serveArchive } from "./archive";
import { notFoundResponse, placeholderResponse, unavailableResponse } from "./pages";
import { routerOwnRoute, stripRouterBasePath } from "./rewrite";
import { createVersionsHandler } from "./versions-handler";

export interface ArchiveHandlerDeps {
  getReader: () => ManifestReader;
  /** Called per request, so the test seam in `archive.ts` is honoured. */
  get: () => Getter;
  /** `ROUTER_BASE_PATH`, validated by `normalizeRouterBasePath`. */
  basePath?: string;
}

/**
 * The catch-all route handler behind `proxy.ts`: every path the proxy does not
 * rewrite arrives here, and an archive-backed version is served from the Blob
 * store with the headers `serveArchive` computes. It is a route handler rather
 * than middleware because Vercel's CDN never caches a response produced by
 * middleware, while a route handler's response is cached per its own
 * `Cache-Control`, so the `s-maxage` on pages and payloads only ever produced a
 * HIT at coder.com's edge, never at the router's own.
 *
 * The handler resolves the request on its own rather than trusting anything
 * the proxy computed: the two share `resolveRoute`, `stripRouterBasePath`, and
 * `routerOwnRoute`, so they agree by construction, and the handler stays
 * correct if the proxy is ever retired.
 */
export function createArchiveHandler(
  deps: ArchiveHandlerDeps,
): (request: Request) => Promise<Response> {
  const basePath = normalizeRouterBasePath(deps.basePath);
  const versions = createVersionsHandler(deps.getReader);
  return async (request) => {
    // The archive only ever answers reads; refuse anything else before the
    // manifest or the store is consulted.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const { pathname } = new URL(request.url);
    const relative = stripRouterBasePath(pathname, basePath);
    // The proxy normally rewrites these to the root-mounted routes before
    // routing; `/favicon.ico` at the root is excluded from its matcher and
    // lands here directly, and the rest is what keeps this handler complete on
    // its own.
    const own = routerOwnRoute(relative);
    if (own === "versions") return versions(request);
    if (own === "favicon") return notFoundResponse();

    let manifest: Awaited<ReturnType<ManifestReader["read"]>>["manifest"];
    try {
      ({ manifest } = await deps.getReader().read());
    } catch (error) {
      // A store outage or a missing env var on cold start must not 500 every
      // path; degrade to a single plain-text unavailable response instead.
      console.error("docs-router: manifest unavailable", error);
      return unavailableResponse();
    }

    const target = resolveRoute(pathname, manifest, { basePath });
    // The literal root with nothing to serve there (no mainline published, or
    // a base path that puts the site elsewhere) keeps its placeholder; any
    // other unresolved path is an unknown version.
    if (!target) return pathname === "/" ? placeholderResponse() : notFoundResponse();
    // A version still on a Vercel deployment is rewritten upstream by the
    // proxy and never reaches this handler; one that does has no origin the
    // router will fetch from here, so it is treated as unpublished.
    if (!isArchiveDeployment(target.deployment)) return notFoundResponse();

    try {
      const served = await serveArchive(target, request, { get: deps.get() });
      // A miss, or a path with an unsafe segment, falls through to the
      // router's own 404 page, the same as an unknown version id.
      return served ?? notFoundResponse();
    } catch (error) {
      // A store outage or an expired OIDC token must not 500 every archived
      // path; degrade to the same unavailable response a manifest outage
      // gets, but log it distinctly so an operator is not sent chasing the
      // versions store for what is actually a Blob problem.
      console.error("docs-router: archive read failed", error);
      return unavailableResponse();
    }
  };
}
