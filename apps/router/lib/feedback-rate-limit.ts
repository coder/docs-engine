import { checkRateLimit } from "@vercel/firewall";

export interface RateLimiter {
  /** `headers` are the request's, which the firewall needs to find its host and the client. */
  allow(key: string, limit: number, windowMs: number, headers?: Headers): Promise<boolean>;
}

type FirewallCheck = (key: string, headers?: Headers) => Promise<boolean>;
type CheckRateLimit = (
  id: string,
  options?: { rateLimitKey?: string; headers?: Headers; timeout?: number },
) => Promise<{ rateLimited: boolean; error?: "not-found" | "blocked" }>;

export interface RateLimiterOptions {
  now?: () => number;
  firewall?: FirewallCheck;
  maxEntries?: number;
  firewallTimeoutMs?: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const FIREWALL_TIMEOUT_MS = 3000;

interface Bucket {
  hits: number[];
  windowMs: number;
}

// The firewall rule owns its own limit and window; a missing rule throws so the caller falls back.
export function createFirewallCheck(
  ruleId: string,
  check: CheckRateLimit = checkRateLimit,
): FirewallCheck {
  return async (key, headers) => {
    const { rateLimited, error } = await check(ruleId, {
      rateLimitKey: key,
      ...(headers ? { headers } : {}),
      timeout: FIREWALL_TIMEOUT_MS,
    });
    if (error === "not-found") throw new FirewallRuleNotFound();
    return !rateLimited && error === undefined;
  };
}

class FirewallRuleNotFound extends Error {
  override name = "FirewallRuleNotFound";
}

class FirewallTimeout extends Error {
  override name = "FirewallTimeout";
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FirewallTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const firewallTimeoutMs = options.firewallTimeoutMs ?? FIREWALL_TIMEOUT_MS + 500;
  const buckets = new Map<string, Bucket>();
  let fallbackLogged = false;

  function sweep(at: number): void {
    for (const [key, bucket] of buckets) {
      const last = bucket.hits[bucket.hits.length - 1];
      if (last === undefined || last + bucket.windowMs <= at) buckets.delete(key);
    }
  }

  // A full map of live keys refuses a new key rather than evicting a live counter.
  function allowLocal(key: string, limit: number, windowMs: number): boolean {
    const at = now();
    const id = `${limit}:${windowMs}:${key}`;
    let bucket = buckets.get(id);
    if (!bucket) {
      if (buckets.size >= maxEntries) sweep(at);
      if (buckets.size >= maxEntries) return false;
      bucket = { hits: [], windowMs };
      buckets.set(id, bucket);
    }
    bucket.hits = bucket.hits.filter((hit) => hit + windowMs > at);
    if (bucket.hits.length >= limit) return false;
    bucket.hits.push(at);
    return true;
  }

  return {
    async allow(key, limit, windowMs, headers) {
      const { firewall } = options;
      if (!firewall) return allowLocal(key, limit, windowMs);
      try {
        // The rule's own limit applies when the firewall answers; limit and windowMs only feed the fallback.
        return await withTimeout(
          Promise.resolve().then(() => firewall(key, headers)),
          firewallTimeoutMs,
        );
      } catch (error) {
        if (!fallbackLogged) {
          fallbackLogged = true;
          console.error(
            "docs-router: feedback firewall check failed, counting in memory",
            error instanceof Error ? error.name : "",
          );
        }
        return allowLocal(key, limit, windowMs);
      }
    },
  };
}
