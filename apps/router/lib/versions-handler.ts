import { createHash } from "node:crypto";
import { type ManifestReader, assembleVersionsDocument } from "@coder/docs-manifest";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
};

/**
 * `/versions.json`: the manifest assembled into the public document.
 * `generatedAt` is the snapshot's fetch time, not the request time, so the
 * ETag only changes when the manifest does and conditional requests get 304s.
 */
export function createVersionsHandler(getReader: () => ManifestReader): (request: Request) => Promise<Response> {
  return async (request) => {
    let snapshot: Awaited<ReturnType<ManifestReader["read"]>>;
    try {
      snapshot = await getReader().read();
    } catch (error) {
      console.error("docs-router: /versions.json has no manifest to serve", error);
      return new Response(JSON.stringify({ error: "manifest unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    const body = JSON.stringify(assembleVersionsDocument(snapshot.manifest, new Date(snapshot.fetchedAt)));
    const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { ...HEADERS, etag } });
    }
    return new Response(body, { status: 200, headers: { ...HEADERS, etag } });
  };
}
