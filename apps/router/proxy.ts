import { normalizeRouterBasePath } from "@coder/docs-manifest";
import { type NextRequest, NextResponse } from "next/server";
import { getManifestReader } from "./lib/manifest";
import { forwardedRequestHeaders, planRewrite } from "./lib/rewrite";

const basePath = normalizeRouterBasePath(process.env.ROUTER_BASE_PATH);

/**
 * Every request except the router's own routes is proxied to the version
 * deployment the manifest names. A path with no `@<id>` segment, including
 * `/_next/*` asset requests, belongs to the mainline line, whose deployment is
 * built at the root; `/@<id>/...` belongs to that version. Unknown ids fall
 * through to the router's 404 page.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { manifest } = await getManifestReader().read();
  const plan = planRewrite(request.nextUrl, manifest, {
    basePath,
    bypassSecret: process.env.ARCHIVE_PROTECTION_BYPASS_SECRET,
  });
  if (!plan) return NextResponse.next();
  const headers = forwardedRequestHeaders(request.headers);
  for (const [name, value] of plan.headers) headers.set(name, value);
  return NextResponse.rewrite(plan.destination, { request: { headers } });
}

export const config = {
  matcher: ["/((?!versions\\.json$|favicon\\.ico$).*)"],
};
