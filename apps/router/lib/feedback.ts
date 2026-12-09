import { normalizeRouterBasePath } from "@coder/docs-manifest";
import { createFeedbackHandler } from "./feedback-handler";
import { archiveGet } from "./archive";
import { createObjectIndex } from "./object-index";
import { createPageLookup } from "./feedback-page";
import { createLinearSink } from "./feedback-linear";
import { createFirewallCheck, createRateLimiter } from "./feedback-rate-limit";
import { getManifestReader } from "./manifest";

const DEFAULT_ORIGIN = "https://coder.com";

function bareOrigin(entry: string): string | null {
  const trimmed = entry.trim();
  if (!URL.canParse(trimmed)) return null;
  const url = new URL(trimmed);
  const plain = url.pathname === "/" && url.search === "" && url.hash === "" && !url.username;
  return plain && (url.protocol === "https:" || url.protocol === "http:") ? url.origin : null;
}

export function parseAllowedOrigins(value: string | undefined): string[] {
  const origins: string[] = [];
  for (const entry of (value ?? "").split(",")) {
    const origin = bareOrigin(entry);
    if (origin !== null && !origins.includes(origin)) origins.push(origin);
  }
  return origins.length > 0 ? origins : [DEFAULT_ORIGIN];
}

export function parsePageOrigin(value: string | undefined): string {
  return (value === undefined ? null : bareOrigin(value)) ?? DEFAULT_ORIGIN;
}

type Env = Record<string, string | undefined>;

export function createFeedbackHandlerFromEnv(env: Env): (request: Request) => Promise<Response> {
  const { LINEAR_CLIENT_ID: clientId, LINEAR_CLIENT_SECRET: clientSecret } = env;
  const { LINEAR_TEAM_ID: teamId } = env;
  const limiter = (ruleId: string | undefined) =>
    createRateLimiter({ firewall: ruleId ? createFirewallCheck(ruleId) : undefined });
  const basePath = normalizeRouterBasePath(env.ROUTER_BASE_PATH);
  return createFeedbackHandler({
    pageExists: createPageLookup({
      get: archiveGet,
      basePath,
      objectIndex: createObjectIndex({ archive: () => ({ get: archiveGet() }) }),
    }),
    getReader: getManifestReader,
    sink:
      clientId && clientSecret && teamId
        ? createLinearSink({ clientId, clientSecret, teamId })
        : undefined,
    pageLimiter: limiter(env.FEEDBACK_PAGE_RATE_LIMIT_RULE_ID),
    globalLimiter: limiter(env.FEEDBACK_GLOBAL_RATE_LIMIT_RULE_ID),
    allowedOrigins: parseAllowedOrigins(env.FEEDBACK_ALLOWED_ORIGINS),
    pageOrigin: parsePageOrigin(env.FEEDBACK_PAGE_ORIGIN),
    basePath,
    sharedEgress: env.FEEDBACK_SHARED_EGRESS === "1",
  });
}

let handler: ((request: Request) => Promise<Response>) | undefined;

/** One handler, and so one sink token and one set of counters, per isolate. */
export function getFeedbackHandler(): (request: Request) => Promise<Response> {
  handler ??= createFeedbackHandlerFromEnv(process.env);
  return handler;
}
