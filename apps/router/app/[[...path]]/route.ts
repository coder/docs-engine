import { archiveGet } from "../../lib/archive";
import { createArchiveHandler } from "../../lib/archive-handler";
import { getManifestReader } from "../../lib/manifest";
import { getReleasesHandler } from "../../lib/releases";
import rules from "../../redirects.json" with { type: "json" };

// Run per request and let the response's own `Cache-Control` reach the CDN:
// the manifest can change under any path, so nothing here may be prerendered
// or cached by Next itself.
export const dynamic = "force-dynamic";

const handler = createArchiveHandler({
  getReader: getManifestReader,
  get: archiveGet,
  basePath: process.env.ROUTER_BASE_PATH,
  releases: () => getReleasesHandler()(),
  redirects: rules,
});

// Every method is exported so a write reaches the handler's own 405 with
// `Allow: GET, HEAD`, as `serveArchive` has always answered, instead of Next's
// generic one.
export {
  handler as GET,
  handler as HEAD,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
};
