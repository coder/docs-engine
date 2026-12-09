import assert from "node:assert/strict";
import { test } from "node:test";
import { createFirewallCheck, createRateLimiter } from "./feedback-rate-limit.js";

const HOUR = 60 * 60 * 1000;

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

test("refuses the fourth call in one window and allows again after it", async () => {
  const c = clock();
  const limiter = createRateLimiter({ now: c.now });
  assert.equal(await limiter.allow("ip:page", 3, HOUR), true);
  assert.equal(await limiter.allow("ip:page", 3, HOUR), true);
  assert.equal(await limiter.allow("ip:page", 3, HOUR), true);
  assert.equal(await limiter.allow("ip:page", 3, HOUR), false);
  c.advance(HOUR + 1);
  assert.equal(await limiter.allow("ip:page", 3, HOUR), true);
});

test("refused calls do not extend the window", async () => {
  const c = clock();
  const limiter = createRateLimiter({ now: c.now });
  await limiter.allow("k", 1, 1000);
  c.advance(900);
  assert.equal(await limiter.allow("k", 1, 1000), false);
  c.advance(200);
  assert.equal(await limiter.allow("k", 1, 1000), true);
});

test("different keys do not share a bucket", async () => {
  const limiter = createRateLimiter({ now: clock().now });
  assert.equal(await limiter.allow("a", 1, HOUR), true);
  assert.equal(await limiter.allow("a", 1, HOUR), false);
  assert.equal(await limiter.allow("b", 1, HOUR), true);
});

test("allow returns a promise for every input", () => {
  const limiter = createRateLimiter({ now: clock().now });
  assert.equal(limiter.allow("a", 1, HOUR) instanceof Promise, true);
  assert.equal(limiter.allow("a", 1, HOUR) instanceof Promise, true);
});

test("a false from the firewall refuses without touching the local bucket", async () => {
  let local = 0;
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: async () => {
      local += 1;
      return false;
    },
  });
  assert.equal(await limiter.allow("k", 3, HOUR), false);
  assert.equal(local, 1);
});

test("a true from the firewall allows", async () => {
  const limiter = createRateLimiter({ now: clock().now, firewall: async () => true });
  assert.equal(await limiter.allow("k", 1, HOUR), true);
  assert.equal(await limiter.allow("k", 1, HOUR), true);
});

test("a firewall rejection falls back to the local bucket", async () => {
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: async () => {
      throw new Error("firewall down");
    },
  });
  assert.equal(await limiter.allow("k", 2, HOUR), true);
  assert.equal(await limiter.allow("k", 2, HOUR), true);
  assert.equal(await limiter.allow("k", 2, HOUR), false);
});

test("a synchronous firewall throw falls back to the local bucket", async () => {
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: () => {
      throw new Error("sync failure");
    },
  });
  assert.equal(await limiter.allow("k", 1, HOUR), true);
  assert.equal(await limiter.allow("k", 1, HOUR), false);
});

test("expired entries are swept before a live one is evicted at the cap", async () => {
  const c = clock();
  const limiter = createRateLimiter({ now: c.now, maxEntries: 2 });
  await limiter.allow("live", 1, 10_000);
  c.advance(1);
  await limiter.allow("short", 1, 1000);
  c.advance(1500);
  await limiter.allow("new", 1, 1000);
  assert.equal(await limiter.allow("live", 1, 10_000), false);
});

test("a map full of live keys refuses a new key and keeps the live counters", async () => {
  const c = clock();
  const limiter = createRateLimiter({ now: c.now, maxEntries: 2 });
  await limiter.allow("a", 1, HOUR);
  await limiter.allow("b", 1, HOUR);
  assert.equal(await limiter.allow("c", 1, HOUR), false);
  assert.equal(await limiter.allow("a", 1, HOUR), false);
  assert.equal(await limiter.allow("b", 1, HOUR), false);
  c.advance(HOUR + 1);
  assert.equal(await limiter.allow("c", 1, HOUR), true);
});

test("the firewall adapter refuses when the firewall reports the key rate limited", async () => {
  const seen: string[] = [];
  const check = createFirewallCheck("feedback-page", async (id, options) => {
    seen.push(`${id}|${options?.rateLimitKey}`);
    return { rateLimited: true };
  });
  assert.equal(await check("ip:page"), false);
  assert.equal(seen[0], "feedback-page|ip:page");
});

test("the firewall adapter allows when the key is not rate limited", async () => {
  const check = createFirewallCheck("feedback-page", async () => ({ rateLimited: false }));
  assert.equal(await check("k"), true);
});

test("the firewall adapter rejects when the rule is missing so the caller falls back", async () => {
  const check = createFirewallCheck("feedback-page", async () => ({
    rateLimited: false,
    error: "not-found",
  }));
  await assert.rejects(check("k"));
});

test("the firewall adapter refuses when the firewall blocked the request", async () => {
  const check = createFirewallCheck("feedback-page", async () => ({
    rateLimited: true,
    error: "blocked",
  }));
  assert.equal(await check("k"), false);
});

test("one key used with different limits or windows keeps separate buckets", async () => {
  const limiter = createRateLimiter({ now: clock().now });
  assert.equal(await limiter.allow("k", 1, HOUR), true);
  assert.equal(await limiter.allow("k", 1, HOUR), false);
  assert.equal(await limiter.allow("k", 2, HOUR), true);
  assert.equal(await limiter.allow("k", 1, 1000), true);
});

test("a hung firewall falls back to the local bucket after the timeout", async () => {
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: () => new Promise<boolean>(() => {}),
    firewallTimeoutMs: 20,
  });
  assert.equal(await limiter.allow("k", 1, HOUR), true);
  assert.equal(await limiter.allow("k", 1, HOUR), false);
});

test("the firewall answer decides regardless of the limit and window passed", async () => {
  const limiter = createRateLimiter({ now: clock().now, firewall: async () => true });
  for (let i = 0; i < 5; i += 1) assert.equal(await limiter.allow("k", 1, 1), true);
});

test("a clock moving backwards over-refuses rather than allows", async () => {
  const c = clock();
  const limiter = createRateLimiter({ now: c.now });
  await limiter.allow("k", 1, 1000);
  c.advance(-5000);
  assert.equal(await limiter.allow("k", 1, 1000), false);
});

test("the firewall adapter passes a timeout to the firewall check", async () => {
  let timeout: number | undefined;
  const check = createFirewallCheck("r", async (_id, options) => {
    timeout = options?.timeout;
    return { rateLimited: false };
  });
  await check("k");
  assert.equal(typeof timeout, "number");
});

test("the firewall adapter refuses on any error value other than not-found", async () => {
  const check = createFirewallCheck("r", async () => ({
    rateLimited: false,
    error: "blocked",
  }));
  assert.equal(await check("k"), false);
});

test("the firewall adapter hands the request's headers to the firewall check", async () => {
  let seen: Headers | undefined;
  const check = createFirewallCheck("r", async (_id, options) => {
    seen = options?.headers instanceof Headers ? options.headers : undefined;
    return { rateLimited: false };
  });
  const headers = new Headers({ host: "coder.com", "x-real-ip": "203.0.113.9" });
  await check("k", headers);
  assert.equal(seen?.get("host"), "coder.com");
  assert.equal(seen?.get("x-real-ip"), "203.0.113.9");
});

test("the limiter passes the request's headers on to the firewall", async () => {
  let host: string | null | undefined;
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: async (_key, headers) => {
      host = headers?.get("host");
      return true;
    },
  });
  await limiter.allow("k", 1, HOUR, new Headers({ host: "coder.com" }));
  assert.equal(host, "coder.com");
});

test("a firewall failure is logged once by class, never with the key, and still falls back", async (t) => {
  const lines: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => void lines.push(args.join(" ")));
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: async () => {
      throw new TypeError("headers or request options are required for ip 203.0.113.9");
    },
  });
  assert.equal(await limiter.allow("ip-203.0.113.9:page", 1, HOUR), true);
  assert.equal(await limiter.allow("ip-203.0.113.9:page", 1, HOUR), false);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.includes("TypeError"), true);
  assert.equal(lines[0]?.includes("203.0.113.9"), false);
  assert.equal(lines[0]?.includes("page"), false);
});

test("a rule the firewall does not know is logged once and falls back", async (t) => {
  const lines: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => void lines.push(args.join(" ")));
  const limiter = createRateLimiter({
    now: clock().now,
    firewall: createFirewallCheck("missing", async () => ({
      rateLimited: false,
      error: "not-found",
    })),
  });
  assert.equal(await limiter.allow("k", 1, HOUR), true);
  assert.equal(await limiter.allow("k", 1, HOUR), false);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.includes("FirewallRuleNotFound"), true);
});
