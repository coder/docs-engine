import {
  type ManifestReader,
  canonicalFeedbackPath,
  normalizeRouterBasePath,
} from "@coder/docs-manifest";
import { DEV_ID, versionSegment, versionUrlPrefix } from "@coder/docs-manifest/version-segment";
import { ipAddress } from "@vercel/functions/headers";
import { isIPv4, isIPv6 } from "node:net";
import { FeedbackPayloadError, parseFeedbackPayload } from "./feedback-payload";
import type { PageLookup } from "./feedback-page";
import type { FeedbackSink } from "./feedback-linear";
import type { RateLimiter } from "./feedback-rate-limit";
import { feedbackTitle, renderFeedbackComment, sanitizeFeedbackText } from "./feedback-render";

export const FEEDBACK_MAX_BODY_BYTES = 8 * 1024;
export const FEEDBACK_MIN_ELAPSED_MS = 800;
export const FEEDBACK_WINDOW_MS = 60 * 60 * 1000;
export const FEEDBACK_PAGE_LIMIT = 3;
export const FEEDBACK_SHARED_EGRESS_PAGE_LIMIT = 30;
export const FEEDBACK_GLOBAL_LIMIT = 600;
export const FEEDBACK_STORE_RETRY_AFTER_S = 30;

export interface FeedbackHandlerDeps {
  getReader: () => ManifestReader;
  /** Absent when the Linear configuration is missing; every request then answers 503. */
  sink: FeedbackSink | undefined;
  pageLimiter: RateLimiter;
  globalLimiter: RateLimiter;
  allowedOrigins: string[];
  basePath: string;
  /** The origin the written page URL carries. */
  pageOrigin: string;
  /** The router sees one shared egress address, so the page key drops the ip. */
  sharedEgress?: boolean;
  /** Whether the exported page exists in the version's archive; rejects on a store failure. */
  pageExists: PageLookup;
  /** The client address; the platform's `ipAddress`, which a client cannot set, by default. */
  clientIp?: (request: Request) => string | undefined;
}

const SAME_SITE = new Set(["same-origin", "same-site"]);
const ACCEPTED = { ok: true };

function expandIpv6(address: string): number[] | null {
  const zone = address.indexOf("%");
  const bare = zone === -1 ? address : address.slice(0, zone);
  const halves = bare.split("::");
  if (halves.length > 2) return null;
  const toGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const groups: number[] = [];
    for (const piece of part.split(":")) {
      if (isIPv4(piece)) {
        const [a = 0, b = 0, c = 0, d = 0] = piece.split(".").map(Number);
        groups.push(a * 256 + b, c * 256 + d);
      } else if (/^[0-9a-f]{1,4}$/i.test(piece)) {
        groups.push(Number.parseInt(piece, 16));
      } else {
        return null;
      }
    }
    return groups;
  };
  const head = toGroups(halves[0] ?? "");
  const tail = toGroups(halves[1] ?? "");
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...Array.from({ length: fill }, () => 0), ...tail];
}

/** The limiter key for an address: IPv4 as is, IPv6 grouped by /64, anything else `unknown`. */
export function groupIp(raw: string | null): string {
  const ip = raw?.trim() ?? "";
  if (isIPv4(ip)) return ip;
  if (!isIPv6(ip)) return "unknown";
  const groups = expandIpv6(ip);
  if (!groups) return "unknown";
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [high = 0, low = 0] = groups.slice(6);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

class TooLarge extends Error {}

async function readCapped(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > FEEDBACK_MAX_BODY_BYTES) {
    throw new TooLarge();
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > FEEDBACK_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function isJson(request: Request): boolean {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  return type === "application/json";
}

export function createFeedbackHandler(
  deps: FeedbackHandlerDeps,
): (request: Request) => Promise<Response> {
  const basePath = normalizeRouterBasePath(deps.basePath);
  const retryAfter = String(FEEDBACK_WINDOW_MS / 1000);

  return async (request) => {
    // Only validated values are added, so the outcome line never holds client text.
    const fields: Record<string, unknown> = {};
    const respond = (
      outcome: string,
      status: number,
      body: object,
      headers: Record<string, string> = {},
    ): Response => {
      const ts = new Date().toISOString();
      console.info(`docs-router: feedback ${JSON.stringify({ ts, outcome, status, ...fields })}`);
      return new Response(JSON.stringify(body), {
        status,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          ...headers,
        },
      });
    };
    const reject = (reason: string, status: number, headers?: Record<string, string>) =>
      respond(`rejected:${reason}`, status, { error: reason }, headers);
    const disabled = () => respond("disabled", 503, { error: "disabled" });

    const { sink } = deps;
    if (!sink || deps.allowedOrigins.length === 0) return disabled();
    if (request.method !== "POST") return reject("method", 405, { allow: "POST" });
    const requestOrigin = request.headers.get("origin");
    if (requestOrigin === null || !deps.allowedOrigins.includes(requestOrigin)) {
      return reject("origin", 403);
    }
    const site = request.headers.get("sec-fetch-site");
    if (site === null || !SAME_SITE.has(site)) return reject("fetch-site", 403);
    if (!isJson(request)) return reject("content-type", 415);

    let manifest;
    try {
      ({ manifest } = await deps.getReader().read());
    } catch (error) {
      console.error(
        "docs-router: feedback manifest read failed",
        error instanceof Error ? error.name : "",
      );
      return disabled();
    }
    const { feedback } = manifest;
    if (!feedback?.enabled) return disabled();

    let raw: Uint8Array;
    try {
      raw = await readCapped(request);
    } catch (error) {
      if (error instanceof TooLarge) return reject("too-large", 413);
      return reject("invalid-payload", 400);
    }

    let payload;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      payload = parseFeedbackPayload(JSON.parse(text));
    } catch (error) {
      if (
        !(error instanceof FeedbackPayloadError) &&
        !(error instanceof SyntaxError) &&
        !(error instanceof TypeError)
      ) {
        console.error(
          "docs-router: feedback payload check failed",
          error instanceof Error ? error.name : "",
        );
      }
      return reject("invalid-payload", 400);
    }

    const { version } = payload.page;
    const path = canonicalFeedbackPath(payload.page.path);
    Object.assign(fields, { version, path, kind: payload.kind });

    if (payload.hp !== "" || payload.elapsedMs < FEEDBACK_MIN_ELAPSED_MS) {
      return respond("rejected:bot", 202, ACCEPTED);
    }

    const known =
      manifest.lines.has(version) ||
      manifest.tags.has(version) ||
      (version === DEV_ID && manifest.dev !== undefined);
    if (!known) return reject("unknown-version", 400);

    const pageKey = `/${versionSegment(version)}${path}`;
    if (feedback.muted.some((entry) => canonicalFeedbackPath(entry) === pageKey)) {
      return reject("muted", 403);
    }

    const referer = request.headers.get("referer");
    if (referer !== null) {
      const accepted = deps.allowedOrigins.some((allowed) => {
        if (!URL.canParse(referer)) return false;
        const url = new URL(referer);
        if (url.origin !== allowed) return false;
        const at = canonicalFeedbackPath(url.pathname);
        const versioned = `${basePath}/${versionUrlPrefix(version)}${path}`;
        const rootServed = version === manifest.mainline ? `${basePath}${path}` : null;
        return at === versioned || at === rootServed;
      });
      if (!accepted) return reject("referer", 403);
    }

    try {
      const exists = await deps.pageExists({ manifest, version, path, signal: request.signal });
      if (!exists) return reject("unknown-page", 404);
    } catch (error) {
      console.error(
        "docs-router: feedback page check failed",
        error instanceof Error ? error.name : "",
      );
      return respond(
        "upstream-error",
        503,
        { error: "upstream-error" },
        { "retry-after": String(FEEDBACK_STORE_RETRY_AFTER_S) },
      );
    }

    const shared = deps.sharedEgress === true;
    const ip = groupIp((deps.clientIp ?? ipAddress)(request) ?? null);
    try {
      const pageOk = await deps.pageLimiter.allow(
        shared
          ? `page:${versionSegment(version)}:${path}`
          : `page:${ip}:${versionSegment(version)}:${path}`,
        shared ? FEEDBACK_SHARED_EGRESS_PAGE_LIMIT : FEEDBACK_PAGE_LIMIT,
        FEEDBACK_WINDOW_MS,
        request.headers,
      );
      if (!pageOk) {
        return respond(
          "rate-limited",
          429,
          { error: "rate-limited" },
          { "retry-after": retryAfter },
        );
      }
      const globalOk = await deps.globalLimiter.allow(
        "global",
        FEEDBACK_GLOBAL_LIMIT,
        FEEDBACK_WINDOW_MS,
        request.headers,
      );
      if (!globalOk) {
        return respond("rate-limited", 503, { error: "busy" }, { "retry-after": retryAfter });
      }
    } catch (error) {
      console.error(
        "docs-router: feedback rate limiter failed",
        error instanceof Error ? error.name : "",
      );
      return respond("upstream-error", 503, { error: "upstream-error" });
    }

    const pageUrl = `${deps.pageOrigin}${basePath}/${versionUrlPrefix(version)}${path}`;
    let commentId: string;
    try {
      ({ commentId } = await sink.submit({
        title: feedbackTitle(version, path),
        body: renderFeedbackComment({
          rating: payload.opinion,
          text: payload.message,
          pageUrl,
          version,
          follows: payload.follows,
        }),
      }));
    } catch (error) {
      console.error("docs-router: feedback sink failed", error instanceof Error ? error.name : "");
      return respond("upstream-error", 502, { error: "upstream-error" });
    }
    const { redactions } = sanitizeFeedbackText(payload.message);
    Object.assign(fields, { commentId, ...(redactions.length > 0 ? { redactions } : {}) });
    return respond("accepted", 202, ACCEPTED);
  };
}
