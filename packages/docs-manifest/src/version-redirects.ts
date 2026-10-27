// A version's own redirects: `docs/redirects.json` from the coder/coder commit
// the version was built from, validated at publish, stored beside the
// version's archive, and applied by the router on a miss inside that version.
// Routes are relative to the version's docs root, so one file never leaks
// into another version.

/** The object each archive prefix carries, beside `_publish.json`. */
export const VERSION_REDIRECTS_KEY = "_redirects.json";

/** Larger than any real file by orders of magnitude; refuses a runaway one. */
export const MAX_VERSION_REDIRECTS_BYTES = 1024 * 1024;

/** Redirect hops followed for one request; a longer chain is not followed. */
export const MAX_REDIRECT_HOPS = 3;

/**
 * A rule in its normalized form, which is also the contract's own form:
 * `source` and `destination` are routes below the version's docs root (no
 * leading slash, no `.md`), `source` may end in `/*`, `destination` is `/` for
 * the docs root, a route optionally followed by one `#fragment`, a route ending
 * in `/*` (only under a wildcard source, never with a fragment), or an allowed
 * `https://` URL.
 */
export interface VersionRedirect {
  source: string;
  destination: string;
  permanent: boolean;
}

/** Where a request goes: a route in the same version, or an allowlisted external URL. */
export type VersionRedirectTarget = (
  | { kind: "route"; route: string; fragment?: string }
  | { kind: "external"; url: string }
) & { status: 307 | 308 };

const SEGMENT = /^[A-Za-z0-9._-]+$/;
const RULE_FIELDS = new Set(["source", "destination", "permanent"]);
const EXTERNAL_PREFIXES = ["https://github.com/coder/", "https://coder.com/"];
// The router's own base paths: a destination under one is served by this router again, so it would redirect to itself.
const ROUTER_PATHS = ["/docs", "/beta-docs"];
const EXTERNAL_BODY = /^[A-Za-z0-9._/-]+$/;
// Legacy trailing parameters that stand for `/*`: `:name*`, `:name(.*)`, and the
// allowlisted `:name([A-Za-z0-9._-]+)*` the engine's own file uses.
const LEGACY_WILDCARD = /\/:[A-Za-z_][A-Za-z0-9_]*(?:\*|\(\.\*\)|\(\[A-Za-z0-9\._-\]\+\)\*)$/;

const FRAGMENT = /^[A-Za-z0-9._-]+$/;
const isSegment = (segment: string) => SEGMENT.test(segment) && segment !== "." && segment !== "..";
const isRoute = (route: string) => route !== "" && route.split("/").every(isSegment);

function fail(index: number, rule: unknown, message: string): never {
  const source =
    typeof rule === "object" && rule !== null && "source" in rule
      ? ` (source ${JSON.stringify((rule as { source: unknown }).source)})`
      : "";
  throw new Error(`redirects: rule ${index + 1}${source}: ${message}`);
}

/** `/docs/a/:rest*` as `a/*`, `/docs` and `/docs/` as `/`; anything else is not legacy. */
function fromLegacy(value: string): string {
  if (value === "/docs" || value === "/docs/") return "/";
  if (!value.startsWith("/docs/")) return value;
  const route = value.slice("/docs/".length).replace(LEGACY_WILDCARD, "/*");
  return route.startsWith(":") ? `/${route}` : route;
}

function externalProblem(url: string): string | null {
  if (!EXTERNAL_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return `external destination must start with ${EXTERNAL_PREFIXES.join(" or ")}`;
  }
  const path = url.slice(url.indexOf("/", "https://".length)).toLowerCase();
  if (ROUTER_PATHS.some((base) => path === base || path.startsWith(`${base}/`))) {
    return `external destination may not be under ${ROUTER_PATHS.join(" or ")}, which this router serves`;
  }
  const body = url.slice("https://".length);
  if (
    !EXTERNAL_BODY.test(body) ||
    body.includes("//") ||
    !body.split("/").every((s) => s !== ".." && s !== ".")
  ) {
    return "external destination may only use letters, digits, dot, underscore, hyphen and slash after the scheme, with no parameter, query, fragment, or dot segment";
  }
  return null;
}

/** Whether a URL is an external destination a rule may name. */
export function isAllowedExternalRedirect(url: string): boolean {
  return externalProblem(url) === null;
}

function normalizeRule(raw: unknown, index: number, legacy: boolean): VersionRedirect {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return fail(index, raw, "must be an object");
  }
  const unknown = Object.keys(raw).filter((key) => !RULE_FIELDS.has(key));
  if (unknown.length > 0) return fail(index, raw, `unknown field ${unknown.join(", ")}`);
  const { source, destination, permanent = true } = raw as Record<string, unknown>;
  if (typeof source !== "string" || typeof destination !== "string") {
    return fail(index, raw, "source and destination must be strings");
  }
  if (typeof permanent !== "boolean") return fail(index, raw, "permanent must be a boolean");

  const from = legacy ? fromLegacy(source) : source;
  const wildcard = from.endsWith("/*");
  if (!isRoute(wildcard ? from.slice(0, -2) : from)) {
    return fail(
      index,
      raw,
      "source must be a route (segments of letters, digits, dot, underscore and hyphen joined by /, no leading or trailing slash, no .md), optionally ending in /*",
    );
  }

  const to = legacy ? fromLegacy(destination) : destination;
  if (to.startsWith("https://")) {
    const problem = externalProblem(to);
    if (problem) return fail(index, raw, problem);
  } else if (to !== "/") {
    const hash = to.indexOf("#");
    const target = hash === -1 ? to : to.slice(0, hash);
    const splat = target.endsWith("/*");
    if (hash !== -1 && (splat || !FRAGMENT.test(to.slice(hash + 1)))) {
      return fail(
        index,
        raw,
        "a destination fragment must match [A-Za-z0-9._-]+ and only follows a non-wildcard route",
      );
    }
    if (!isRoute(splat ? target.slice(0, -2) : target)) {
      return fail(
        index,
        raw,
        "destination must be / , a route with an optional #fragment, a route ending in /*, or an allowed https:// URL",
      );
    }
    if (splat && !wildcard)
      return fail(index, raw, "destination may end in /* only when the source does");
  }
  return { source: from, destination: to, permanent };
}

/**
 * Validate a decoded `docs/redirects.json`. With `legacy`, `/docs/...` routes
 * and trailing `:name*` parameters are accepted and rewritten to the contract's
 * form. One bad rule throws: a version never publishes half a rule set.
 */
export function normalizeVersionRedirects(
  value: unknown,
  { legacy = false }: { legacy?: boolean } = {},
): VersionRedirect[] {
  if (!Array.isArray(value)) throw new Error("redirects: the file must be a JSON array");
  return value.map((rule, index) => normalizeRule(rule, index, legacy));
}

/** Parse the body of a `docs/redirects.json`, legacy forms included; CRLF and a BOM are fine. */
export function parseVersionRedirectsFile(text: string): VersionRedirect[] {
  if (text.length > MAX_VERSION_REDIRECTS_BYTES) {
    throw new Error(`redirects: the file is larger than ${MAX_VERSION_REDIRECTS_BYTES} bytes`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`redirects: the file is not valid JSON: ${(error as Error).message}`);
  }
  return normalizeVersionRedirects(value, { legacy: true });
}

/** The artifact stored under `VERSION_REDIRECTS_KEY`: the normalized rules, always written, possibly empty. */
export function serializeVersionRedirects(rules: readonly VersionRedirect[]): string {
  return `${JSON.stringify({ version: 1, rules })}\n`;
}

/** Read an artifact back, strictly: the router trusts nothing the build job wrote. */
export function parseVersionRedirectsArtifact(text: string): VersionRedirect[] {
  if (text.length > MAX_VERSION_REDIRECTS_BYTES) {
    throw new Error(`redirects: the artifact is larger than ${MAX_VERSION_REDIRECTS_BYTES} bytes`);
  }
  const value: unknown = JSON.parse(text);
  if (
    typeof value !== "object" ||
    value === null ||
    (value as { version?: unknown }).version !== 1
  ) {
    throw new Error("redirects: unrecognised artifact");
  }
  return normalizeVersionRedirects((value as { rules?: unknown }).rules);
}

/**
 * The first rule matching `path`, a request path relative to the version's
 * docs root (`/a/b`, one trailing slash ignored), compared case-insensitively
 * as Next's matcher does; a wildcard keeps the request's case. Null for the
 * root, for a path with any segment outside the route alphabet, and when no
 * rule matches.
 */
export function matchVersionRedirect(
  rules: readonly VersionRedirect[],
  path: string,
): VersionRedirectTarget | null {
  const route = path.replace(/^\//, "").replace(/\/$/, "");
  if (!isRoute(route)) return null;
  const folded = route.toLowerCase();
  for (const rule of rules) {
    const wildcard = rule.source.endsWith("/*");
    const prefix = (wildcard ? rule.source.slice(0, -2) : rule.source).toLowerCase();
    let rest: string;
    if (folded === prefix) rest = "";
    else if (wildcard && folded.startsWith(`${prefix}/`)) rest = route.slice(prefix.length + 1);
    else continue;
    const status = rule.permanent ? 308 : 307;
    if (rule.destination.startsWith("https://")) {
      return { kind: "external", url: rule.destination, status };
    }
    if (rule.destination === "/") return { kind: "route", route: "", status };
    if (rule.destination.endsWith("/*")) {
      const base = rule.destination.slice(0, -2);
      return { kind: "route", route: rest === "" ? base : `${base}/${rest}`, status };
    }
    const hash = rule.destination.indexOf("#");
    if (hash !== -1) {
      return {
        kind: "route",
        route: rule.destination.slice(0, hash),
        fragment: rule.destination.slice(hash + 1),
        status,
      };
    }
    return { kind: "route", route: rule.destination, status };
  }
  return null;
}

/**
 * `matchVersionRedirect`, following chained rules for up to `MAX_REDIRECT_HOPS`
 * and refusing a loop. A chain is temporary when any of its rules is. Null when
 * nothing matches or the chain does not settle.
 */
export function resolveVersionRedirect(
  rules: readonly VersionRedirect[],
  path: string,
): VersionRedirectTarget | null {
  const seen = new Set<string>();
  let current = path;
  let status: 307 | 308 | undefined;
  let fragment: string | undefined;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const next = matchVersionRedirect(rules, current);
    if (next === null) break;
    if (hop === MAX_REDIRECT_HOPS) return null;
    status = status === 307 || next.status === 307 ? 307 : 308;
    if (next.kind === "external") return { ...next, status };
    const from = current.replace(/^\//, "").replace(/\/$/, "");
    if (next.route !== from && next.route.toLowerCase() === from.toLowerCase()) {
      // A case-only rule would match its own destination again.
      fragment = next.fragment ?? fragment;
      current = `/${next.route}`;
      break;
    }
    if (seen.has(next.route)) return null;
    seen.add(next.route);
    fragment = next.fragment ?? fragment;
    current = `/${next.route}`;
  }
  if (status === undefined) return null;
  const route = current.replace(/^\//, "");
  return fragment === undefined
    ? { kind: "route", route, status }
    : { kind: "route", route, fragment, status };
}
