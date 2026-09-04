import { type ObjectPath, type RouteTarget, objectPath } from "@coder/docs-manifest";
import { get as blobGet } from "@vercel/blob";

type Getter = typeof blobGet;
let getOverride: Getter | undefined;
/** Test seam: replace the Blob getter (pass undefined to restore the SDK). */
export function setArchiveGetForTests(replacement: Getter | undefined): void {
  getOverride = replacement;
}
export function archiveGet(): Getter {
  return getOverride ?? blobGet;
}

/**
 * A version's deployment is an archive object-store prefix, not a Vercel
 * deployment, when its origin is a Vercel Blob store host. The store issues
 * one such host per team; only its subdomain varies.
 */
export function isArchiveDeployment(deployment: string): boolean {
  return new URL(deployment).hostname.endsWith(".blob.vercel-storage.com");
}

/**
 * Combine the deployment's own path prefix (the archive folder a version was
 * published under, without its origin) with the object path the request maps
 * to, so the same `objectPath` mapping used to publish an archive also reads
 * it back.
 */
export function archiveKey(target: RouteTarget): ObjectPath {
  const mapped = objectPath(target.path);
  if (mapped.kind === "redirect") return mapped;
  const prefix = new URL(target.deployment).pathname.replace(/^\/+/, "");
  return { kind: "object", key: prefix ? `${prefix}/${mapped.key}` : mapped.key };
}

const SECURITY: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy":
    "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
};
const SVG_CSP = "sandbox; frame-ancestors 'self'";

/**
 * The response headers for an archive object: the same security header sets
 * `apps/docs/vercel.json` applies to its own output, plus a cache rule that
 * treats build-fingerprinted `_next/static/` assets as immutable and
 * everything else (pages, and unfingerprinted assets like `favicon.ico`) as
 * short-lived so a republish is picked up within a minute.
 */
export function responseHeadersFor(key: string, contentType: string): Headers {
  const headers = new Headers(SECURITY);
  if (key.endsWith(".svg")) headers.set("content-security-policy", SVG_CSP);
  headers.set("content-type", contentType);
  headers.set("cache-control", key.includes("/_next/static/") ? "public, max-age=31536000, immutable" : "public, max-age=60");
  return headers;
}

/**
 * Serve a request from the private archive. Returns null on a miss so the
 * proxy falls through to the router's 404 page.
 */
export async function serveArchive(target: RouteTarget, request: Request, deps: { get: Getter }): Promise<Response | null> {
  const mapped = archiveKey(target);
  if (mapped.kind === "redirect") return new Response(null, { status: 308, headers: { location: mapped.location } });
  const ifNoneMatch = request.headers.get("if-none-match") ?? undefined;
  const result = await deps.get(mapped.key, { access: "private", ...(ifNoneMatch ? { ifNoneMatch } : {}) });
  if (!result) return null;
  const headers = responseHeadersFor(mapped.key, result.blob.contentType ?? "application/octet-stream");
  headers.set("etag", result.blob.etag);
  if (result.statusCode === 304 || !result.stream) return new Response(null, { status: 304, headers });
  return new Response(result.stream, { status: 200, headers });
}
