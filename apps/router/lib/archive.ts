import { analyticsEnabled, docsContentSecurityPolicy } from "@coder/docs-config";
import {
  type ObjectPath,
  type RouteTarget,
  couldBeArchiveObject,
  hasUnsafePathSegment,
  isVersionShapedSegment,
  objectPath,
  readBlobTextWithLimit,
} from "@coder/docs-manifest";
import { get as blobGet } from "@vercel/blob";

export type Getter = typeof blobGet;
let getOverride: Getter | undefined;
/** Test seam: replace the Blob getter (pass undefined to restore the SDK). */
export function setArchiveGetForTests(replacement: Getter | undefined): void {
  getOverride = replacement;
}
export function archiveGet(): Getter {
  return getOverride ?? blobGet;
}

/**
 * How long a read waits for the store to answer with its status and headers
 * before the router gives up and answers 503. It bounds only that wait, never
 * the body: once the store has answered, the object streams for as long as it
 * takes, since the search index alone is about 30 MB and a limit on the whole
 * response would cut it off mid-stream on a slow connection.
 */
export const STORE_HEADERS_TIMEOUT_MS = 10_000;

/**
 * How long one attempt waits for the store's status and headers before it is
 * cancelled and retried, within `STORE_HEADERS_TIMEOUT_MS`.
 */
export const STORE_ATTEMPT_TIMEOUT_MS = 4_000;

/** How many times a read the store failed transiently is asked again, after the first attempt. */
export const STORE_READ_RETRIES = 2;
// The first retry waits 100 to 200 ms, the second 200 to 400 ms.
const STORE_RETRY_BASE_MS = 100;

type GetOptions = Parameters<Getter>[1];
export type ArchiveDeps = {
  get: Getter;
  headersTimeoutMs?: number;
  attemptTimeoutMs?: number;
  /** Test seam: the wait between attempts, which must end early when `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Test seam: a number in [0, 1) that spreads the wait, `Math.random` by default. */
  jitter?: () => number;
  objectIndex?: {
    /** The keys a version's archive holds, relative to its prefix; null when unknown. */
    keys: (deployment: string) => Promise<ReadonlySet<string> | null>;
    /** The router's normalized base path, which archive keys carry ahead of the version segment. */
    basePath: string;
  };
};

// The statuses the store answers for a key it cannot take; still failures, since a broken token gets a 400 too.
const KEY_REFUSAL_STATUSES = new Set([400, 414]);
// The store answers these in short bursts for reads that succeed moments later; a 403 comes back on every retry.
const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504]);
// `@vercel/blob`'s MAXIMUM_PATHNAME_LENGTH, which it does not export: no stored key is longer.
const MAX_KEY_LENGTH = 950;

/** A store read, or one attempt at it, that the router gave up waiting on. */
export class StoreTimeoutError extends Error {
  constructor(timeoutMs: number, attempts = 1) {
    super(
      attempts > 1
        ? `the store did not answer within ${timeoutMs} ms on any of ${attempts} attempts`
        : `the store did not answer within ${timeoutMs} ms`,
    );
    this.name = "StoreTimeoutError";
  }
}

/** The HTTP status of a failed store read; the SDK carries it only in the message. */
export function storeStatusOf(error: unknown): number | null {
  const match =
    error instanceof Error ? /Failed to fetch blob: (\d{3})\b/.exec(error.message) : null;
  return match === null ? null : Number(match[1]);
}

/** Whether the store refused the requested key itself. */
export function isStoreKeyRefusal(error: unknown): boolean {
  const status = storeStatusOf(error);
  return status !== null && KEY_REFUSAL_STATUSES.has(status);
}

/** Whether a failed store read is worth asking again. */
export function isTransientStoreFailure(error: unknown): boolean {
  const status = storeStatusOf(error);
  return status !== null && TRANSIENT_STATUSES.has(status);
}

/** The wait before retry `attempt` (1 for the first): doubling from the base, in the upper half of each step. */
export function storeRetryDelayMs(attempt: number, jitter: () => number): number {
  const ceiling = STORE_RETRY_BASE_MS * 2 ** attempt;
  return Math.floor(ceiling / 2 + jitter() * (ceiling / 2));
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

/**
 * `read`, given a signal that also aborts after `timeoutMs`, and rejected with
 * a `StoreTimeoutError` then even if it ignores that signal, or rejects with
 * its own abort error before the timer's rejection settles the race. The timer
 * stops once `read` settles, so a body still streaming is never cut off.
 */
async function withStoreTimeout<T>(
  timeoutMs: number,
  signal: AbortSignal,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new StoreTimeoutError(timeoutMs);
      timeout.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([read(AbortSignal.any([signal, timeout.signal])), timedOut]);
  } catch (error) {
    if (timeout.signal.aborted) throw timeout.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `get`, asked again up to `STORE_READ_RETRIES` times when the store fails
 * with a transient status (see `isTransientStoreFailure`) or an attempt has
 * not answered within `STORE_ATTEMPT_TIMEOUT_MS`. A miss, any other error,
 * and a read whose signal has aborted are never retried, and the last error
 * is rethrown as is, so the caller logs the store's own message. When every
 * attempt timed out, the rethrown timeout names the attempt count.
 */
async function getWithRetries(
  key: string,
  options: GetOptions,
  signal: AbortSignal,
  deps: ArchiveDeps,
): ReturnType<Getter> {
  const sleep = deps.sleep ?? sleepUnlessAborted;
  const jitter = deps.jitter ?? Math.random;
  const attemptTimeoutMs = deps.attemptTimeoutMs ?? STORE_ATTEMPT_TIMEOUT_MS;
  let everyAttemptTimedOut = true;
  for (let attempt = 1; ; attempt++) {
    try {
      return await withStoreTimeout(attemptTimeoutMs, signal, (attemptSignal) =>
        deps.get(key, { ...options, abortSignal: attemptSignal }),
      );
    } catch (error) {
      const timedOut = error instanceof StoreTimeoutError;
      everyAttemptTimedOut &&= timedOut;
      if (attempt > STORE_READ_RETRIES && everyAttemptTimedOut && !signal.aborted) {
        throw new StoreTimeoutError(attemptTimeoutMs, attempt);
      }
      if (
        attempt > STORE_READ_RETRIES ||
        signal.aborted ||
        !(timedOut || isTransientStoreFailure(error))
      ) {
        throw error;
      }
      const status = timedOut ? "timeout" : storeStatusOf(error);
      console.warn(
        `docs-router: archive read retry (status ${status}, attempt ${attempt} of ${STORE_READ_RETRIES + 1}, key ${key})`,
      );
      await sleep(storeRetryDelayMs(attempt, jitter), signal);
      if (signal.aborted) throw signal.reason;
    }
  }
}

/**
 * `get` with its retries, cancelled when the client disconnects (for the
 * whole read, body included) or when the store has not answered within the
 * headers timeout. The timeout spans every attempt and the waits between
 * them, so a retry never holds a request longer than one read could.
 */
async function readObject(
  key: string,
  options: GetOptions,
  request: Request,
  deps: ArchiveDeps,
): ReturnType<Getter> {
  return withStoreTimeout(
    deps.headersTimeoutMs ?? STORE_HEADERS_TIMEOUT_MS,
    request.signal,
    (signal) => getWithRetries(key, options, signal, deps),
  );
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
};
const SANDBOX_CSP = "sandbox; frame-ancestors 'self'";

/**
 * Only an HTML page runs the docs site's scripts, so only a page gets the page
 * policy. Everything else (SVG, XML, JSON, text, media, scripts, styles) is
 * either loaded by a page, which ignores a subresource's policy, or opened on
 * its own, where `sandbox` stops any script inside it from running on this
 * origin. The key is lower-cased as `contentTypeFor` lower-cases it on upload,
 * so `x.SVG` (stored as `image/svg+xml`) is sandboxed too; deciding from the
 * key rather than the stored type covers the 304, which has no type. The page
 * policy is the docs app's own (`@coder/docs-config`), widened for coder.com's
 * consent manager and tag manager only while this deployment's
 * `DOCS_ANALYTICS` is on.
 */
function securityHeadersFor(key: string): Headers {
  const headers = new Headers(SECURITY);
  headers.set(
    "content-security-policy",
    key.toLowerCase().endsWith(".html")
      ? docsContentSecurityPolicy({ analytics: analyticsEnabled(process.env) })
      : SANDBOX_CSP,
  );
  return headers;
}

/**
 * Whether a key's `_next/static/` segment is the version's own build output —
 * immediately under the archive prefix, or under at most two more leading
 * segments (a configured router base path and the version segment) — rather
 * than something a request path happened to name that way further down the
 * tree, which must not be cached as immutable.
 */
function isFingerprintedAsset(key: string, prefix: string): boolean {
  const rest = prefix && key.startsWith(`${prefix}/`) ? key.slice(prefix.length + 1) : key;
  const segments = rest.split("/");
  const nextIndex = segments.indexOf("_next");
  return nextIndex !== -1 && nextIndex <= 2 && segments[nextIndex + 1] === "static";
}

/** Whether a key under the prefix is the build's own `_next/static/` asset: under the base path, optionally after the version segment. */
function isOwnBuildAsset(storedKey: string, basePath: string): boolean {
  const base = basePath.split("/").filter(Boolean);
  const segments = storedKey.split("/");
  if (base.some((segment, i) => segments[i] !== segment)) return false;
  const rest = segments.slice(base.length);
  const nextIndex = rest[0] === "_next" ? 0 : isVersionShapedSegment(rest[0] ?? "") ? 1 : -1;
  return nextIndex !== -1 && rest[nextIndex] === "_next" && rest[nextIndex + 1] === "static";
}

/**
 * Pages, payloads, and everything else that is not a fingerprinted
 * asset: browsers revalidate on every use (`max-age=0`), but every edge in
 * front of the router keeps a copy for a minute and serves it while it fetches
 * a fresh one, so a reader's request is answered from the nearest edge rather
 * than by a function call and a store read. A publish is visible everywhere
 * within a minute, and a page that is served stale a little longer still
 * renders; a mismatched navigation payload only makes the client fall back to
 * a page load.
 */
export const SHORT_LIVED = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";

function cacheControlFor(key: string, prefix: string): string {
  return isFingerprintedAsset(key, prefix) ? "public, max-age=31536000, immutable" : SHORT_LIVED;
}

/**
 * The cache rule under both names Vercel's CDN honours. With `Cache-Control`
 * alone, the router's own edge consumes `s-maxage` and
 * `stale-while-revalidate` and forwards only `public, max-age=0`, so the edge
 * in front of it (coder.com's rewrite) would have nothing left to cache on.
 * `CDN-Cache-Control` is forwarded downstream unmodified and, once present,
 * makes Vercel pass `Cache-Control` through as is, so every hop sees the same
 * rule readers saw when the middleware served these bytes.
 */
export function setCacheRule(headers: Headers, rule: string): Headers {
  headers.set("cache-control", rule);
  headers.set("cdn-cache-control", rule);
  return headers;
}

/**
 * The security headers plus the cache rule, with no `Content-Type`: shared by
 * the 200 response (which adds one, from the blob) and the 304 response
 * (which must not carry one at all — see `serveArchive`).
 */
function baseHeadersFor(key: string, prefix: string): Headers {
  return setCacheRule(securityHeadersFor(key), cacheControlFor(key, prefix));
}

/**
 * The response headers for an archive object: the same security header sets
 * `apps/docs/vercel.json` applies to its own output, plus a cache rule that
 * treats build-fingerprinted `_next/static/` assets as immutable and
 * everything else (pages, and unfingerprinted assets like `favicon.ico`) as
 * short-lived so a republish is picked up within a minute.
 */
export function responseHeadersFor(key: string, contentType: string, prefix = ""): Headers {
  const headers = baseHeadersFor(key, prefix);
  headers.set("content-type", contentType);
  return headers;
}

/**
 * The docs site's own not-found page, as the archive under `deployment`
 * carries it: every version's export writes `_not-found/index.html` beside
 * its pages (under the base path, never under the version segment), rendered
 * inside that version's docs shell. Served with status 404 and the headers a
 * page gets, the short-lived cache rule included, so a probe for a missing
 * page is answered from the edge like the plain 404 was; a page published
 * after that appears within the same minute the manifest cache imposes.
 * Returns null when the archive has no such object (a publish that predates
 * it), so the caller can try another version's or fall back to plain HTML.
 *
 * No conditional read and no `ETag`: the object is fetched as the body of a
 * 404, and a validator on it would let a client's `If-None-Match` for the
 * missing URL turn into a 304 that says nothing about the page it asked for.
 */
export async function serveNotFoundPage(
  deployment: string,
  basePath: string,
  request: Request,
  deps: ArchiveDeps,
): Promise<Response | null> {
  const target: RouteTarget = { deployment, path: `${basePath}/_not-found/`, versionId: "" };
  const mapped = archiveKey(target);
  const result = await readObject(mapped.key, { access: "private" }, request, deps);
  if (!result?.stream) return null;
  const headers = responseHeadersFor(
    mapped.key,
    result.blob.contentType ?? "text/html; charset=utf-8",
    prefixFor(target),
  );
  if (request.method === "HEAD") {
    void result.stream.cancel().catch(() => {});
    return new Response(null, { status: 404, headers });
  }
  return new Response(result.stream, { status: 404, headers });
}

/** What the store holds at one of a version's own bookkeeping objects. */
export type ArchiveTextRead =
  | { kind: "absent" }
  | { kind: "not-modified" }
  | { kind: "too-large"; reportedSize: number }
  | { kind: "text"; text: string; etag: string };

/**
 * One of the publisher's objects at the root of the deployment's archive
 * prefix (`_redirects.json`, `_objects.json`), as text. An object over
 * `maxBytes` is reported as `too-large` without its body being read: the
 * store's reported size is checked first, and the read itself stops at the
 * cap in case the size is missing or wrong. With `ifNoneMatch`, an unchanged
 * object is `not-modified` and its body is not sent. A store failure throws.
 */
export async function readArchiveText(
  deployment: string,
  name: string,
  maxBytes: number,
  request: Request,
  deps: ArchiveDeps,
  ifNoneMatch?: string,
): Promise<ArchiveTextRead> {
  const prefix = prefixFor({ deployment, path: "/", versionId: "" });
  const key = prefix ? `${prefix}/${name}` : name;
  const result = await readObject(
    key,
    { access: "private", ...(ifNoneMatch ? { ifNoneMatch } : {}) },
    request,
    deps,
  );
  if (result?.statusCode === 304) return { kind: "not-modified" };
  if (!result?.stream) return { kind: "absent" };
  const { stream, blob } = result;
  const text = await readBlobTextWithLimit({ stream, size: blob.size }, maxBytes);
  return text === null
    ? { kind: "too-large", reportedSize: blob.size }
    : { kind: "text", text, etag: blob.etag };
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((char) => char.charCodeAt(0) < 0x20 || char === "\u007f");
}

/** The key as a store that percent-decodes it would read it; null when it does not decode. */
function decodedKey(key: string): string | null {
  try {
    return decodeURIComponent(key);
  } catch {
    return null;
  }
}

/**
 * Serve a request from the private archive. Returns null on a miss, or on a
 * request whose path this router will not resolve against the store at all,
 * so the handler falls through to the not-found page.
 */
export async function serveArchive(
  target: RouteTarget,
  request: Request,
  deps: ArchiveDeps,
): Promise<Response | null> {
  // The archive only ever answers reads; anything else gets a plain 405
  // rather than being forwarded to the store.
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  if (hasUnsafePathSegment(target.path) || !couldBeArchiveObject(target.path)) return null;

  const mapped = archiveKey(target);
  const prefix = prefixFor(target);
  // Belt-and-braces: `archiveKey` only ever builds a key by concatenating the
  // prefix with a mapped path, so this should always hold; assert it anyway
  // so the invariant does not come to depend solely on that call site never
  // changing.
  if (prefix !== "" && !mapped.key.startsWith(`${prefix}/`)) return null;
  // The publisher's and build's own bookkeeping objects sit at the prefix root.
  // Refused here rather than sent: the store would answer 400 or 414, which the handler treats as a failure.
  const storedKey = prefix === "" ? mapped.key : mapped.key.slice(prefix.length + 1);
  const relativeKey = decodedKey(storedKey);
  if (
    relativeKey === null ||
    (relativeKey.startsWith("_") && !relativeKey.includes("/")) ||
    hasControlCharacter(relativeKey) ||
    (prefix === "" ? 0 : prefix.length + 1) + relativeKey.length > MAX_KEY_LENGTH
  ) {
    return null;
  }
  // An in-place republish puts new fingerprinted assets before it rewrites the index, so those skip it.
  const index = deps.objectIndex;
  const listed = index ? await index.keys(target.deployment) : null;
  if (
    index &&
    listed &&
    !listed.has(relativeKey) &&
    !listed.has(storedKey) &&
    !isOwnBuildAsset(storedKey, index.basePath)
  ) {
    return null;
  }

  const ifNoneMatch = request.headers.get("if-none-match") ?? undefined;
  // The read goes through the Blob store's own CDN cache (the SDK's default;
  // `useCache: false` would add `?cache=0` and fetch from origin storage on
  // every miss at the router's edge). Every archive key lives under
  // `versions/<id>/<sha>/`, so a publish never changes the bytes behind a
  // key, and the publisher uploads them with a one-year TTL. The one path that
  // does rewrite a prefix in place, `republish-lines.yml` with `tags: true`
  // (the emergency fix for a defect in shared client code that must reach
  // frozen tags), is covered by the store's overwrite propagation, which
  // Vercel documents at up to 60 seconds regardless of the object's TTL: the
  // same minute the client-facing `s-maxage=60` below already tolerates.
  // https://vercel.com/docs/vercel-blob/private-storage#consistent-reads
  const result = await readObject(
    mapped.key,
    { access: "private", ...(ifNoneMatch ? { ifNoneMatch } : {}) },
    request,
    deps,
  );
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

  const headers = responseHeadersFor(
    mapped.key,
    result.blob.contentType ?? "application/octet-stream",
    prefix,
  );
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
