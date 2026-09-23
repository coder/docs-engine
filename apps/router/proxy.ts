import { normalizeRouterBasePath, resolveRoute } from "@coder/docs-manifest";
import { type NextRequest, NextResponse } from "next/server";
import { isArchiveDeployment } from "./lib/archive";
import { getManifestReader } from "./lib/manifest";
import { unavailableResponse } from "./lib/pages";
import {
  forwardedRequestHeaders,
  planRewrite,
  routerOwnRoute,
  stripRouterBasePath,
} from "./lib/rewrite";

const basePath = normalizeRouterBasePath(process.env.ROUTER_BASE_PATH);

// `NextResponse`, not a plain `Response`: the two are wire-identical here,
// but a plain `Response` constructed while `next/server`'s `NextRequest` is
// in play trips Next's request-scoped `AsyncLocalStorage` invariant in this
// test harness (`next/dist/server/app-render/async-local-storage.js`), even
// though it works fine in the real middleware runtime. NextResponse
// sidesteps it and is what every other branch in this function returns.
function unavailable(): NextResponse {
  const response = unavailableResponse();
  return new NextResponse(response.body, response);
}

/**
 * Only what must happen before routing lives here: rewrites. A version whose
 * manifest deployment is still a Vercel deployment URL is rewritten to it with
 * the bypass header; a path with no `@<id>` segment, including `/_next/*`
 * asset requests, belongs to the mainline line, whose deployment is built at
 * the root, and `/@<id>/...` belongs to that version. Everything else — every
 * archive-backed version, and every unknown id — is passed through untouched
 * to the catch-all route handler (`app/[[...path]]/route.ts`), which serves
 * the archive and the router's 404. Vercel's CDN never caches a response this
 * function produces, but it does cache the route handler's per its
 * `Cache-Control`, which is why the archive is not served from here.
 *
 * The matcher below only excludes `/versions.json` and `/favicon.ico` at the
 * root, so under a configured `ROUTER_BASE_PATH` those same routes arrive
 * here as `<basePath>/versions.json` etc. and must be rewritten back to the
 * router's own root-mounted routes before anything is proxied upstream; the
 * same rule also catches a stray trailing slash on `/versions.json` at the
 * root, which the matcher's `$`-anchored exclusion does not.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const own = routerOwnRoute(stripRouterBasePath(request.nextUrl.pathname, basePath));
  if (own === "versions") return NextResponse.rewrite(new URL("/versions.json", request.nextUrl));
  if (own === "favicon") return NextResponse.rewrite(new URL("/favicon.ico", request.nextUrl));

  try {
    const { manifest } = await getManifestReader().read();
    const target = resolveRoute(request.nextUrl.pathname, manifest, { basePath });
    if (!target || isArchiveDeployment(target.deployment)) return NextResponse.next();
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
    // degrade to a single plain-text unavailable response instead. The route
    // handler would reach the same conclusion, but answering here keeps a
    // Vercel-deployment version from falling through to it as a 404.
    console.error("docs-router: manifest unavailable", error);
    return unavailable();
  }
}

export const config = {
  matcher: ["/((?!versions\\.json$|favicon\\.ico$).*)"],
};
