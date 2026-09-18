import { type ObjectPath, type RouteTarget, hasUnsafePathSegment, objectPath } from "@coder/docs-manifest";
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

/** The deployment's own path prefix: its pathname, without the origin or a leading slash. */
function prefixFor(target: RouteTarget): string {
  return new URL(target.deployment).pathname.replace(/^\/+/, "");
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
  const prefix = prefixFor(target);
  return { kind: "object", key: prefix ? `${prefix}/${mapped.key}` : mapped.key };
}

// The unsafe-segment rule is `@coder/docs-manifest`'s, shared with both base
// path normalizers: a segment that is `.`/`..`, that percent-encodes a dot,
// slash, or backslash, or that carries a literal backslash could let a
// downstream object-store gateway that percent-decodes and resolves dot
// segments — unlike this router, and unlike the WHATWG URL parser
// `NextRequest` already ran the pathname through — escape the version's own
// key prefix. Reject the request outright rather than trust that no such
// gateway ever sits behind the store.

const SECURITY: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy":
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
};
const SVG_CSP = "sandbox; frame-ancestors 'self'";

function securityHeadersFor(key: string): Headers {
  const headers = new Headers(SECURITY);
  if (key.endsWith(".svg")) headers.set("content-security-policy", SVG_CSP);
  return headers;
}

/**
 * Whether a key's `_next/static/` segment is the version's own build output —
 * immediately under the archive prefix, or under at most two more leading
 * segments (a configured router base path and the `@<id>` segment) — rather
 * than something a request path happened to name that way further down the
 * tree, which must not be cached as immutable.
 */
function isFingerprintedAsset(key: string, prefix: string): boolean {
  const rest = prefix && key.startsWith(`${prefix}/`) ? key.slice(prefix.length + 1) : key;
  const segments = rest.split("/");
  const nextIndex = segments.indexOf("_next");
  if (nextIndex !== -1 && nextIndex <= 2 && segments[nextIndex + 1] === "static") return true;
  const apiIndex = segments.indexOf("api");
  return apiIndex !== -1 && apiIndex <= 2 &&
    segments[apiIndex + 1] === "search-semantic" &&
    segments[apiIndex + 2] === "immutable" &&
    /^[a-f0-9]{64}$/.test(segments[apiIndex + 3] ?? "") &&
    segments.length > apiIndex + 4;
}

function cacheControlFor(key: string, prefix: string): string {
  return isFingerprintedAsset(key, prefix) ? "public, max-age=31536000, immutable" : "public, max-age=60";
}

/**
 * The security headers plus the cache rule, with no `Content-Type`: shared by
 * the 200 response (which adds one, from the blob) and the 304 response
 * (which must not carry one at all — see `serveArchive`).
 */
function baseHeadersFor(key: string, prefix: string): Headers {
  const headers = securityHeadersFor(key);
  headers.set("cache-control", cacheControlFor(key, prefix));
  return headers;
}

/**
 * The response headers for an archive object: the same security header sets
 * `apps/docs/vercel.json` applies to its own output, plus a cache rule that
 * treats build-fingerprinted `_next/static/` and semantic search assets as immutable and
 * everything else (pages, and unfingerprinted assets like `favicon.ico`) as
 * short-lived so a republish is picked up within a minute.
 */
export function responseHeadersFor(key: string, contentType: string, prefix = ""): Headers {
  const headers = baseHeadersFor(key, prefix);
  headers.set("content-type", contentType);
  return headers;
}

/**
 * A redirect to the directory form of a page path. Carries the same security
 * headers and a short cache lifetime, and preserves the request's query
 * string (the object mapping that produced `location` only sees the path).
 */
function redirectResponse(location: string, request: Request): Response {
  const headers = securityHeadersFor(location);
  headers.set("cache-control", "public, max-age=60");
  headers.set("location", `${location}${new URL(request.url).search}`);
  return new Response(null, { status: 308, headers });
}

/**
 * Serve a request from the private archive. Returns null on a miss, or on a
 * request whose path this router will not resolve against the store at all,
 * so the proxy falls through to the router's 404 page.
 */
export async function serveArchive(target: RouteTarget, request: Request, deps: { get: Getter }): Promise<Response | null> {
  // The archive only ever answers reads; anything else gets a plain 405
  // rather than being forwarded to the store.
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  if (hasUnsafePathSegment(target.path)) return null;

  const mapped = archiveKey(target);
  if (mapped.kind === "redirect") return redirectResponse(mapped.location, request);

  const prefix = prefixFor(target);
  // Belt-and-braces: `archiveKey` only ever builds a key by concatenating the
  // prefix with a mapped path, so this should always hold; assert it anyway
  // so the invariant does not come to depend solely on that call site never
  // changing.
  if (prefix !== "" && !mapped.key.startsWith(`${prefix}/`)) return null;

  const ifNoneMatch = request.headers.get("if-none-match") ?? undefined;
  // `useCache: false`: almost every key in the archive is immutable, so the
  // SDK's own cache would be harmless — except on the one path that
  // deliberately rewrites a prefix in place, `republish-lines.yml` with
  // `tags: true`, the emergency fix for a defect in shared client code that
  // must reach frozen tags. A cached read there keeps serving the pre-rewrite
  // bytes after the fix is published, which is exactly what that path exists
  // to prevent.
  const result = await deps.get(mapped.key, { access: "private", useCache: false, ...(ifNoneMatch ? { ifNoneMatch } : {}) });
  if (!result) return null;
  // The store defaults `etag` to an empty string when the origin omits one;
  // never echo that as a header, and never let it satisfy a client's
  // `If-None-Match` comparison (the store's own comparison already handles
  // that; this only prevents the router from re-advertising an empty value).
  const etag = result.blob.etag || undefined;

  if (result.statusCode === 304 || !result.stream) {
    // RFC 9110 forbids a 304 from advertising a `Content-Type` that could not
    // have been sent on the 200 it revalidates; the SDK sets `contentType:
    // null` on this arm by contract, so build these headers without one at
    // all rather than falling back to a guessed value a cache might adopt.
    const headers = baseHeadersFor(mapped.key, prefix);
    if (etag) headers.set("etag", etag);
    return new Response(null, { status: 304, headers });
  }

  const headers = responseHeadersFor(mapped.key, result.blob.contentType ?? "application/octet-stream", prefix);
  if (etag) headers.set("etag", etag);
  if (request.method === "HEAD") {
    // The body is never sent, so release it rather than leaving an unconsumed
    // stream attached to the function. HEAD is the version picker's hot path —
    // one probe per version-switch click — so an orphan per probe adds up.
    void result.stream.cancel().catch(() => {});
    return new Response(null, { status: 200, headers });
  }
  return new Response(result.stream, { status: 200, headers });
}
