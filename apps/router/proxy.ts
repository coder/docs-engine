import { normalizeRouterBasePath, resolveRoute } from "@coder/docs-manifest";
import { type NextRequest, NextResponse } from "next/server";
import { archiveGet, isArchiveDeployment, serveArchive } from "./lib/archive";
import { getManifestReader } from "./lib/manifest";
import { forwardedRequestHeaders, planRewrite, stripRouterBasePath } from "./lib/rewrite";

const basePath = normalizeRouterBasePath(process.env.ROUTER_BASE_PATH);

// `NextResponse`, not a plain `Response`: the two are wire-identical here,
// but a plain `Response` constructed while `next/server`'s `NextRequest` is
// in play trips Next's request-scoped `AsyncLocalStorage` invariant in this
// test harness (`next/dist/server/app-render/async-local-storage.js`), even
// though it works fine in the real middleware runtime. NextResponse
// sidesteps it and is what every other branch in this function returns.
function unavailableResponse(): NextResponse {
  return new NextResponse("Documentation is temporarily unavailable.", {
    status: 503,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

/**
 * Every request except the router's own routes is proxied to the version
 * deployment the manifest names. A path with no `@<id>` segment, including
 * `/_next/*` asset requests, belongs to the mainline line, whose deployment is
 * built at the root; `/@<id>/...` belongs to that version. Unknown ids fall
 * through to the router's 404 page.
 *
 * The matcher below only excludes `/versions.json` and `/favicon.ico` at the
 * root, so under a configured `ROUTER_BASE_PATH` those same routes arrive
 * here as `<basePath>/versions.json` etc. and must be rewritten back to the
 * router's own root-mounted routes before anything is proxied upstream; the
 * same rule also catches a stray trailing slash on `/versions.json` at the
 * root, which the matcher's `$`-anchored exclusion does not.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const relative = stripRouterBasePath(request.nextUrl.pathname, basePath);
  if (relative === "/versions.json" || relative === "/versions.json/") {
    return NextResponse.rewrite(new URL("/versions.json", request.nextUrl));
  }
  if (relative !== null && relative.toLowerCase() === "/favicon.ico") {
    return NextResponse.rewrite(new URL("/favicon.ico", request.nextUrl));
  }

  try {
    const { manifest } = await getManifestReader().read();
    const target = resolveRoute(request.nextUrl.pathname, manifest, { basePath });
    if (target && isArchiveDeployment(target.deployment)) {
      try {
        const served = await serveArchive(target, request, { get: archiveGet() });
        // `serveArchive` returns a plain `Response`; re-wrap it as a
        // `NextResponse` so this function's return type stays uniform for
        // every branch (and for the `next/experimental/testing/server`
        // helpers used in tests, which expect one).
        return served ? new NextResponse(served.body, served) : NextResponse.next();
      } catch (error) {
        // A store outage or an expired OIDC token must not 500 every archived
        // path; degrade to the same unavailable response a manifest outage
        // gets, but log it distinctly so an operator is not sent chasing the
        // versions store for what is actually a Blob problem.
        console.error("docs-router: archive read failed", error);
        return unavailableResponse();
      }
    }
    const plan = planRewrite(request.nextUrl, manifest, {
      basePath,
      bypassSecret: process.env.ARCHIVE_PROTECTION_BYPASS_SECRET,
      target,
    });
    if (!plan) return NextResponse.next();
    const headers = forwardedRequestHeaders(request.headers);
    for (const [name, value] of plan.headers) headers.set(name, value);
    return NextResponse.rewrite(plan.destination, { request: { headers } });
  } catch (error) {
    // A store outage or a missing env var on cold start must not 500 every
    // path the matcher covers (everything except the router's own routes);
    // degrade to a single plain-text unavailable response instead.
    console.error("docs-router: manifest unavailable", error);
    return unavailableResponse();
  }
}

export const config = {
  matcher: ["/((?!versions\\.json$|favicon\\.ico$).*)"],
};
