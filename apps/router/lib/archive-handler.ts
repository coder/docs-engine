import {
  type ManifestReader,
  classicVersionRedirect,
  couldBeArchiveObject,
  hasUnsafePathSegment,
  resolveVersionRedirect,
  versionSegment,
  normalizeRouterBasePath,
  isVersionShapedSegment,
  namesDegradedVersion,
  resolveRoute,
} from "@coder/docs-manifest";
import {
  type ArchiveDeps,
  type Getter,
  isArchiveDeployment,
  isStoreKeyRefusal,
  serveArchive,
  serveNotFoundPage,
  setCacheRule,
} from "./archive";
import {
  externalRedirectResponse,
  notFoundResponse,
  placeholderResponse,
  redirectResponse,
  unavailableResponse,
} from "./pages";
import { dottedSlugPath } from "./dotted-slugs";
import { routerOwnRoute, stripRouterBasePath } from "./paths";
import { type DocsRedirect, docsRedirects, redirectMatcher } from "./redirects";
import { pageOfTwin, twinOf } from "./markdown-twins";
import { followRedirects, versionedRedirectPath } from "./versioned-redirects";
import { type ObjectIndex, createObjectIndex } from "./object-index";
import { createVersionRules } from "./version-rules";
import { createVersionsHandler } from "./versions-handler";
import type { StoreFailureKind, StoreFailureReporter } from "./store-failure-report";

export interface ArchiveHandlerDeps {
  getReader: () => ManifestReader;
  /** Called per request, so the test seam in `archive.ts` is honoured. */
  get: () => Getter;
  /** `ROUTER_BASE_PATH`, validated by `normalizeRouterBasePath`. */
  basePath?: string;
  /** Test seam: the store's headers timeout, `STORE_HEADERS_TIMEOUT_MS` by default. */
  headersTimeoutMs?: number;
  /** Test seam: one store read attempt's timeout, `STORE_ATTEMPT_TIMEOUT_MS` by default. */
  attemptTimeoutMs?: number;
  /** Test seam: the wait between store read attempts. */
  sleep?: ArchiveDeps["sleep"];
  /** Serves `/releases.json` under a base path; a plain 404 without it. */
  releases?: () => Promise<Response>;
  /** Serves `/api/feedback` under a base path, for any method; a plain 404 without it. */
  feedback?: (request: Request) => Promise<Response>;
  /** `redirects.json`, also applied to a miss under a version prefix. */
  redirects?: readonly DocsRedirect[];
  /** Test seam: the clock the version redirects cache expires entries by. */
  now?: () => number;
  /** Reports an archive or not-found page read failure; nothing is reported without it. */
  reportStoreFailure?: StoreFailureReporter;
  /** Test seam: the keys each version holds, each archive's `_objects.json` by default. */
  objectIndex?: ObjectIndex;
}

/** A path's shape for a log line, without the path itself. */
function keyShape(path: string): string {
  const encoded = (path.match(/%[0-9A-Fa-f]{2}/g) ?? []).length;
  return `length ${path.length}, ${path.split("/").length - 1} segments, ${encoded} percent-escapes`;
}

/** A target `redirectResponse` refuses is answered as a miss, never as a 500. */
export async function redirectOrNotFound(
  location: string,
  notFound: () => Promise<Response>,
  status?: number,
): Promise<Response> {
  try {
    return redirectResponse(location, status);
  } catch (error) {
    console.error("docs-router: redirect target refused", error);
    return notFound();
  }
}

/**
 * The catch-all route handler: every request that is not the static
 * `/versions.json` or `/releases.json` route arrives here, the router's own routes under a base
 * path included, and a version is served from the Blob store with the headers
 * `serveArchive` computes. It is a route handler rather than middleware
 * because Vercel's CDN never caches a response produced by middleware, while a
 * route handler's response is cached per its own `Cache-Control`.
 */
export function createArchiveHandler(
  deps: ArchiveHandlerDeps,
): (request: Request) => Promise<Response> {
  const basePath = normalizeRouterBasePath(deps.basePath);
  const versions = createVersionsHandler(deps.getReader);
  const matchRedirect = redirectMatcher(docsRedirects(deps.redirects ?? [], basePath));
  const archiveDepsFor = (): ArchiveDeps => ({
    get: deps.get(),
    headersTimeoutMs: deps.headersTimeoutMs,
    attemptTimeoutMs: deps.attemptTimeoutMs,
    sleep: deps.sleep,
  });
  const versionRules = createVersionRules({
    archive: archiveDepsFor,
    now: deps.now,
  });
  const objectIndex =
    deps.objectIndex ?? createObjectIndex({ archive: archiveDepsFor, now: deps.now });
  const now = deps.now ?? Date.now;
  const reportStoreFailure = (kind: StoreFailureKind, error: unknown): void => {
    try {
      deps.reportStoreFailure?.(kind, error);
    } catch {
      // Reporting must never change the response.
    }
  };
  let keyRefusalLoggedAt = Number.NEGATIVE_INFINITY;
  return async (request) => {
    const { pathname, search } = new URL(request.url);
    const relative = stripRouterBasePath(pathname, basePath);
    const own = routerOwnRoute(relative);
    if (own === "feedback") return deps.feedback ? deps.feedback(request) : notFoundResponse();
    // The archive only ever answers reads; refuse anything else before the
    // manifest or the store is consulted.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    if (own === "versions") return versions(request);
    if (own === "releases") return deps.releases ? deps.releases() : notFoundResponse();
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

    // Every miss is answered with the docs site's own not-found page, which
    // renders inside the docs shell: the version the reader was inside when
    // it has one (so the sidebar is that version's), else the mainline's.
    // The plain HTML 404 remains only when neither archive carries the page:
    // no mainline is published, or the archives predate the page. A store
    // failure here degrades to the plain 404 too, never to a 500: the reader
    // asked for a page that does not exist, and a 404 is still the answer.
    const mainline = manifest.mainline ? manifest.lines.get(manifest.mainline) : undefined;
    const notFound = async (inside?: string): Promise<Response> => {
      const candidates = [inside, mainline?.deployment].filter(
        (deployment, index, all): deployment is string =>
          deployment !== undefined &&
          isArchiveDeployment(deployment) &&
          all.indexOf(deployment) === index,
      );
      for (const deployment of candidates) {
        try {
          const page = await serveNotFoundPage(deployment, basePath, request, archiveDepsFor());
          if (page) return page;
        } catch (error) {
          if (!request.signal.aborted) {
            console.error("docs-router: not-found page read failed", error);
            reportStoreFailure("not-found-page-read", error);
          }
        }
      }
      return notFoundResponse();
    };

    const canonical = classicVersionRedirect(pathname, manifest, { basePath });
    if (canonical) return redirectOrNotFound(`${canonical}${search}`, notFound);

    const target = resolveRoute(pathname, manifest, { basePath });
    // The literal root with nothing to serve there (no mainline published, or
    // a base path that puts the site elsewhere) keeps its placeholder; any
    // other unresolved path is an unknown version.
    if (!target) {
      if (pathname === "/") return placeholderResponse();
      const response = await notFound();
      // Other isolates may still serve a version this one dropped as malformed.
      if (namesDegradedVersion(pathname, manifest, { basePath })) {
        setCacheRule(response.headers, "no-store");
      }
      return response;
    }
    // An item written before every version moved to the archive may still name
    // a Vercel deployment; the router fetches from no such origin, so it is
    // treated as unpublished.
    if (!isArchiveDeployment(target.deployment)) return notFound();
    // A path no archive object can have (a scanner's `.env` or `.php`) never reaches the store.
    const archivable = couldBeArchiveObject(target.path);

    const archiveDeps = { ...archiveDepsFor(), objectIndex: { keys: objectIndex, basePath } };
    // A moved page redirects within its version, only to a page that version has.
    let probeFailed = false;
    const redirectIfPage = async (location: string, status: number): Promise<Response | null> => {
      const [path = "", fragment] = location.split("#");
      const moved = resolveRoute(path, manifest, { basePath });
      if (!moved || !isArchiveDeployment(moved.deployment)) return null;
      const probe = new Request(new URL(path, request.url), {
        method: "HEAD",
        signal: request.signal,
      });
      let found: Response | null;
      try {
        found = await serveArchive(moved, probe, archiveDeps);
      } catch (error) {
        if (!request.signal.aborted) console.error("docs-router: moved-page probe failed", error);
        probeFailed = true;
        return null;
      }
      if (found?.status !== 200) return null;
      return redirectOrNotFound(
        `${path}${search}${fragment === undefined ? "" : `#${fragment}`}`,
        () => notFound(target.deployment),
        status,
      );
    };

    // Own rules, then the static ones, which Next answers itself at the root.
    const movedPage = async (): Promise<Response | null> => {
      if (relative === null) return null;
      const firstSlash = relative.indexOf("/", 1);
      const prefixed = isVersionShapedSegment(
        relative.slice(1, firstSlash === -1 ? undefined : firstSlash),
      );
      if (prefixed && firstSlash === -1) return null;
      const rest = prefixed ? relative.slice(firstSlash) : relative;
      if (rest.includes("//") || hasUnsafePathSegment(rest)) return null;
      const root = prefixed ? `${basePath}/${versionSegment(target.versionId)}` : basePath;

      const versioned = async (): Promise<Response | null> => {
        if (!prefixed) return null;
        const redirect = versionedRedirectPath(matchRedirect, basePath, target.versionId, rest);
        return redirect ? redirectIfPage(redirect.location, redirect.status) : null;
      };
      if (!archivable) return versioned();

      const dotted = dottedSlugPath(rest);
      const slugged = dotted === null ? null : await redirectIfPage(`${root}${dotted}`, 308);
      if (slugged) return slugged;

      let ownRules: Awaited<ReturnType<typeof versionRules>> = null;
      try {
        ownRules = await versionRules(target.deployment);
      } catch (error) {
        if (!request.signal.aborted)
          console.error("docs-router: version redirects read failed", error);
        probeFailed = true;
      }
      // A moved page's twin goes to the new page's twin or nowhere, never to its HTML.
      const twinPage = pageOfTwin(rest);
      if (twinPage !== null) {
        const twinRedirect = (page: string, status: number) =>
          redirectIfPage(`${root}${twinOf(page)}`, status);
        const ownTwin = ownRules === null ? null : resolveVersionRedirect(ownRules, twinPage);
        if (ownTwin?.kind === "external") return null;
        if (ownTwin?.kind === "route") {
          const moved = await twinRedirect(`/${ownTwin.route}`, ownTwin.status);
          if (moved) return moved;
        }
        const staticTwin = followRedirects(matchRedirect, basePath, twinPage);
        return staticTwin ? twinRedirect(staticTwin.path, staticTwin.status) : null;
      }

      const version = ownRules === null ? null : resolveVersionRedirect(ownRules, rest);
      if (version?.kind === "external") {
        try {
          return externalRedirectResponse(version.url, version.status);
        } catch (error) {
          console.error("docs-router: redirect target refused", error);
          return notFound(target.deployment);
        }
      }
      if (version?.kind === "route") {
        if (version.route === "") {
          return redirectOrNotFound(
            `${root || "/"}${search}`,
            () => notFound(target.deployment),
            version.status,
          );
        }
        const ownRedirect = await redirectIfPage(
          `${root}/${version.route}${version.fragment === undefined ? "" : `#${version.fragment}`}`,
          version.status,
        );
        if (ownRedirect) return ownRedirect;
      }

      return versioned();
    };

    try {
      const served = await serveArchive(target, request, archiveDeps);
      // A miss, or a path with an unsafe segment, is answered with the
      // not-found page of the version the path named.
      const response =
        served ??
        (await movedPage()) ??
        (archivable ? await notFound(target.deployment) : notFoundResponse());
      // A store blip must not pin a not-found page at the edge for a page that redirects.
      if (probeFailed) setCacheRule(response.headers, "no-store");
      return response;
    } catch (error) {
      if (isStoreKeyRefusal(error)) {
        // One hostile key and a broken token look alike, so the line carries the key's shape, rate-limited.
        if (now() - keyRefusalLoggedAt >= 60_000) {
          keyRefusalLoggedAt = now();
          console.error(
            `docs-router: the store refused a key (${keyShape(target.path)}; logged once a minute)`,
            error,
          );
        }
        return unavailableResponse();
      }
      // A store outage or an expired OIDC token must not 500 every archived
      // path; degrade to the same unavailable response a manifest outage
      // gets, but log it distinctly so an operator is not sent chasing the
      // versions store for what is actually a Blob problem. A client that
      // disconnected cancelled the read itself; that is not a store failure.
      if (!request.signal.aborted) {
        console.error("docs-router: archive read failed", error);
        reportStoreFailure("archive-read", error);
      }
      return unavailableResponse();
    }
  };
}
