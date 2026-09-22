import { createHash } from "node:crypto";
import { type ManifestReader, assembleVersionsDocument } from "@coder/docs-manifest";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
};

/**
 * RFC 9110 §8.8.3: `If-None-Match` may carry a comma-separated list of
 * entity tags, each optionally weak (`W/"..."`), or the wildcard `*`. A CDN
 * or proxy is free to weaken a strong validator in transit, so comparing the
 * raw header against the strong ETag verbatim misses exactly the
 * revalidation requests the cache header is meant to short-circuit.
 */
function matchesEtag(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header.split(",").some((candidate) => {
    const trimmed = candidate.trim();
    if (trimmed === "*") return true;
    const withoutWeak = trimmed.startsWith("W/") ? trimmed.slice(2) : trimmed;
    return withoutWeak === etag;
  });
}

/**
 * `/versions.json`: the manifest assembled into the public document.
 * `generatedAt` is the snapshot's fetch time, not the request time, so the
 * ETag only changes when the manifest does and conditional requests get 304s.
 */
export function createVersionsHandler(
  getReader: () => ManifestReader,
): (request: Request) => Promise<Response> {
  return async (request) => {
    let snapshot: Awaited<ReturnType<ManifestReader["read"]>>;
    try {
      snapshot = await getReader().read();
    } catch (error) {
      console.error("docs-router: /versions.json has no manifest to serve", error);
      return new Response(JSON.stringify({ error: "manifest unavailable" }), {
        status: 503,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
      });
    }
    const body = JSON.stringify(
      assembleVersionsDocument(snapshot.manifest, new Date(snapshot.fetchedAt)),
    );
    const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
    if (matchesEtag(request.headers.get("if-none-match"), etag)) {
      return new Response(null, { status: 304, headers: { ...HEADERS, etag } });
    }
    return new Response(body, { status: 200, headers: { ...HEADERS, etag } });
  };
}
