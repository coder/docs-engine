import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  FEEDBACK_KEY,
  type ManifestReader,
  lineKey,
  tagKey,
  parseManifestItems,
} from "@coder/docs-manifest";
import {
  FEEDBACK_GLOBAL_LIMIT,
  FEEDBACK_MAX_BODY_BYTES,
  FEEDBACK_MIN_ELAPSED_MS,
  FEEDBACK_PAGE_LIMIT,
  FEEDBACK_SHARED_EGRESS_PAGE_LIMIT,
  createFeedbackHandler,
  groupIp,
} from "./feedback-handler.js";
import { FeedbackSinkError, type FeedbackSink } from "./feedback-linear.js";
import { createRateLimiter, type RateLimiter } from "./feedback-rate-limit.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const entry = (id: string, extra: object) => ({
  sha: SHA,
  publishedAt: "2026-10-26T10:00:00Z",
  layout: CANONICAL_LAYOUT,
  id,
  deployment: `${STORE}/versions/${id}/${SHA}`,
  ...extra,
});
const items = (feedback: unknown, tag = false): Record<string, unknown> => ({
  ...(tag
    ? {
        [tagKey("2.36.1")]: entry("2.36.1", {
          line: "2.36",
          ref: "v2.36.1",
        }),
      }
    : {}),
  [lineKey("2.37")]: entry("2.37", { label: "v2.37", ref: "release/2.37" }),
  [DEV_KEY]: entry("main", { ref: "main" }),
  mainline: "2.37",
  ...(feedback === undefined ? {} : { [FEEDBACK_KEY]: feedback }),
});

const MESSAGE = "The helm values table is missing CODER_OIDC_SCOPES, see zebra-quartz-77.";
const IP = "203.0.113.9";
const ORIGIN = "https://coder.com";

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "page",
    opinion: "not-great",
    message: MESSAGE,
    page: { version: "2.37", path: "/admin/users/" },
    submission: "k3j9x2m1",
    follows: null,
    hp: "",
    elapsedMs: 4200,
    widget: 1,
    ...overrides,
  };
}

interface SinkEntry {
  title: string;
  body: string;
}

interface Calls {
  sink: SinkEntry[];
  lookup: Array<{ version: string; path: string }>;
  page: Array<{ key: string; limit: number; windowMs: number; host?: string | null }>;
  global: Array<{ key: string; limit: number; windowMs: number; host?: string | null }>;
}

interface Options {
  feedback?: unknown;
  readerThrows?: boolean;
  sinkError?: Error;
  pageAllow?: boolean;
  globalAllow?: boolean;
  noSink?: boolean;
  sharedEgress?: boolean;
  basePath?: string;
  tag?: boolean;
  allowedOrigins?: string[];
  limiterThrows?: boolean;
  readerOnce?: boolean;
  pageOrigin?: string;
  ip?: string | undefined;
  pageExists?: boolean;
  lookupThrows?: boolean;
}

function setup(options: Options = {}) {
  const calls: Calls = { sink: [], lookup: [], page: [], global: [] };
  const manifest = parseManifestItems(
    items("feedback" in options ? options.feedback : { enabled: true, muted: [] }, options.tag),
  );
  let reads = 0;
  const reader: ManifestReader = {
    read: async () => {
      reads += 1;
      if (options.readerThrows || (options.readerOnce && reads > 1)) {
        throw new Error(`store down ${MESSAGE}`);
      }
      return { manifest, fetchedAt: Date.now() };
    },
  };
  const sink: FeedbackSink = {
    submit: async (submitted) => {
      calls.sink.push(submitted);
      if (options.sinkError) throw options.sinkError;
      return { commentId: "c1" };
    },
  };
  const limiter = (bucket: "page" | "global", allowed: boolean): RateLimiter => ({
    allow: async (key, limit, windowMs, headers) => {
      calls[bucket].push({ key, limit, windowMs, host: headers?.get("host") });
      if (options.limiterThrows) throw new Error(`limiter down ${MESSAGE}`);
      return allowed;
    },
  });
  const handler = createFeedbackHandler({
    getReader: () => reader,
    sink: options.noSink ? undefined : sink,
    pageLimiter: limiter("page", options.pageAllow ?? true),
    globalLimiter: limiter("global", options.globalAllow ?? true),
    allowedOrigins: options.allowedOrigins ?? [ORIGIN],
    basePath: options.basePath ?? "/docs",
    pageOrigin: options.pageOrigin ?? ORIGIN,
    sharedEgress: options.sharedEgress,
    clientIp: () => ("ip" in options ? options.ip : IP),
    pageExists: async ({ version, path }) => {
      calls.lookup.push({ version, path });
      if (options.lookupThrows) throw new Error(`store down ${MESSAGE} ${IP}`);
      return options.pageExists ?? true;
    },
  });
  return { handler, calls };
}

function post(
  body: unknown,
  headers: Record<string, string> = {},
  init: Partial<RequestInit> = {},
): Request {
  return new Request("https://coder.com/docs/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

function only<T>(list: readonly T[]): T {
  assert.equal(list.length, 1);
  const item = list[0];
  if (item === undefined) throw new Error("no item");
  return item;
}

const consoleCalls: string[] = [];
const originals = { info: console.info, error: console.error, warn: console.warn };
const infoLines: string[] = [];

beforeEach(() => {
  consoleCalls.length = 0;
  infoLines.length = 0;
  console.info = (...args: unknown[]) => {
    const line = args.map(String).join(" ");
    consoleCalls.push(line);
    infoLines.push(line);
  };
  console.error = (...args: unknown[]) => void consoleCalls.push(args.map(String).join(" "));
  console.warn = (...args: unknown[]) => void consoleCalls.push(args.map(String).join(" "));
});

afterEach(() => {
  console.info = originals.info;
  console.error = originals.error;
  console.warn = originals.warn;
});

function assertNoLeak(...extra: string[]) {
  const all = consoleCalls.join("\n");
  for (const secret of ["zebra-quartz-77", "OIDC_SCOPES", IP, "203.0.113", "k3j9x2m1", ...extra]) {
    assert.equal(all.includes(secret), false, `log leaks ${secret}`);
  }
}

async function outcome(response: Response): Promise<string> {
  const text = await response.text();
  assertNoBody(text);
  return text;
}

function assertNoBody(text: string) {
  for (const secret of ["zebra-quartz-77", "OIDC_SCOPES", IP, "203.0.113", ORIGIN]) {
    assert.equal(text.includes(secret), false, `body leaks ${secret}`);
  }
}

function lastLine(): Record<string, unknown> {
  const line = infoLines.at(-1);
  if (line === undefined) throw new Error("no outcome line");
  const parsed: unknown = JSON.parse(line.replace(/^docs-router: feedback /, ""));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("no outcome");
  }
  return Object.fromEntries(Object.entries(parsed));
}

function lastOutcome(): string {
  return String(lastLine().outcome);
}

test("a valid submission is accepted and written once with a title and body built from validated values", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload()));
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(await outcome(response), '{"ok":true}');
  const written = only(calls.sink);
  assert.equal(written.title, "Feedback: /v2.37/admin/users/");
  assert.equal(written.body.includes(MESSAGE), true);
  assert.equal(written.body.includes("Page: https://coder.com/docs/v2.37/admin/users/"), true);
  assert.equal(written.body.includes(IP), false);
  assert.equal(lastOutcome(), "accepted");
  assertNoLeak();
});

test("the page URL carries only validated values, never message text", async () => {
  const { handler, calls } = setup({ basePath: "" });
  const message = "https://evil.example/phish?x=1 zebra-quartz-77 and /docs/v2.37/other/";
  await handler(post(payload({ message })));
  const written = only(calls.sink);
  const pageLine = written.body.split("\n").find((line) => line.startsWith("Page: "));
  assert.equal(pageLine, "Page: https://coder.com/v2.37/admin/users/");
});

test("GET is 405 with Allow: POST", async () => {
  const { handler, calls } = setup();
  const response = await handler(new Request("https://coder.com/docs/api/feedback"));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:method");
});

test("an OPTIONS preflight is 405 and carries no CORS headers", async () => {
  const { handler } = setup();
  const response = await handler(
    new Request("https://coder.com/docs/api/feedback", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    }),
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("access-control-allow-methods"), null);
});

test("text/plain is 415", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(JSON.stringify(payload()), { "content-type": "text/plain" }));
  assert.equal(response.status, 415);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:content-type");
});

test("application/json with a charset parameter is accepted", async () => {
  const { handler } = setup();
  const response = await handler(
    post(payload(), { "content-type": "application/json; charset=utf-8" }),
  );
  assert.equal(response.status, 202);
});

test("a body over 8 KiB with a Content-Length is 413 and is not read", async () => {
  const { handler, calls } = setup();
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(16));
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("https://coder.com/docs/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
      "content-length": String(FEEDBACK_MAX_BODY_BYTES + 1),
    },
    body: stream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal(pulled, 0);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:too-large");
});

test("a chunked body with no Content-Length is cut off once it passes the cap", async () => {
  const { handler, calls } = setup();
  let pulled = 0;
  const chunk = new TextEncoder().encode("x".repeat(1024));
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(chunk);
    },
  });
  const request = new Request("https://coder.com/docs/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
    },
    body: stream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  assert.equal(request.headers.get("content-length"), null);
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal(calls.sink.length, 0);
  assert.equal(pulled < 50, true, `pulled ${pulled} chunks`);
});

test("a body exactly at the cap is read", async () => {
  const { handler } = setup();
  const base = JSON.stringify(payload({ message: "" }));
  const padded = `${base}${" ".repeat(FEEDBACK_MAX_BODY_BYTES - base.length)}`;
  assert.equal(padded.length, FEEDBACK_MAX_BODY_BYTES);
  const response = await handler(post(padded));
  assert.equal(response.status, 202);
});

test("a disallowed Origin is 403", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload(), { origin: "https://evil.example" }));
  assert.equal(response.status, 403);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:origin");
});

test("a missing Origin is 403", async () => {
  const { handler } = setup();
  const request = new Request("https://coder.com/docs/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(payload()),
  });
  const response = await handler(request);
  assert.equal(response.status, 403);
});

test("an origin added through the allowed list is accepted", async () => {
  const preview = "https://preview.example";
  const { handler } = setup({ allowedOrigins: [ORIGIN, preview] });
  const response = await handler(post(payload(), { origin: preview }));
  assert.equal(response.status, 202);
});

test("Sec-Fetch-Site cross-site and none are 403", async () => {
  const { handler, calls } = setup();
  for (const site of ["cross-site", "none"]) {
    const response = await handler(post(payload(), { "sec-fetch-site": site }));
    assert.equal(response.status, 403, site);
    assert.equal(lastOutcome(), "rejected:fetch-site");
  }
  assert.equal(calls.sink.length, 0);
});

test("a missing Sec-Fetch-Site is 403", async () => {
  const { handler, calls } = setup();
  const request = new Request("https://coder.com/docs/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(payload()),
  });
  const response = await handler(request);
  assert.equal(response.status, 403);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:fetch-site");
});

test("Sec-Fetch-Site same-site is accepted", async () => {
  const { handler } = setup();
  const response = await handler(post(payload(), { "sec-fetch-site": "same-site" }));
  assert.equal(response.status, 202);
});

test("the manifest reader throwing is 503 and the sink is not called", async () => {
  const { handler, calls } = setup({ readerThrows: true });
  const response = await handler(post(payload()));
  assert.equal(response.status, 503);
  assert.equal(await outcome(response), '{"error":"disabled"}');
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "disabled");
  assertNoLeak("store down");
});

test("a missing, disabled or malformed feedback item is 503 and the sink is not called", async () => {
  for (const feedback of [
    undefined,
    { enabled: false, muted: [] },
    { enabled: "yes", muted: [] },
    { enabled: true, muted: ["not-a-path"] },
  ]) {
    const { handler, calls } = setup({ feedback });
    const response = await handler(post(payload()));
    assert.equal(response.status, 503, JSON.stringify(feedback));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls.sink.length, 0);
    assert.equal(calls.page.length, 0);
    assert.equal(lastOutcome(), "disabled");
  }
});

test("missing sink configuration answers 503 for everything", async () => {
  const { handler, calls } = setup({ noSink: true });
  const response = await handler(post(payload()));
  assert.equal(response.status, 503);
  assert.equal(await outcome(response), '{"error":"disabled"}');
  assert.equal(calls.page.length, 0);
  assert.equal(lastOutcome(), "disabled");
});

test("a muted page is 403 and the sink is not called", async () => {
  const { handler, calls } = setup({ feedback: { enabled: true, muted: ["/v2.37/admin/users/"] } });
  const response = await handler(post(payload()));
  assert.equal(response.status, 403);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:muted");
});

test("a muted page does not mute other pages or versions", async () => {
  const { handler } = setup({ feedback: { enabled: true, muted: ["/v2.37/admin/users/"] } });
  const other = await handler(post(payload({ page: { version: "2.37", path: "/admin/" } })));
  assert.equal(other.status, 202);
  const dev = await handler(post(payload({ page: { version: "main", path: "/admin/users/" } })));
  assert.equal(dev.status, 202);
});

test("a filled honeypot answers 202 and never calls the sink", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload({ hp: "http://spam.example" })));
  assert.equal(response.status, 202);
  assert.equal(await outcome(response), '{"ok":true}');
  assert.equal(calls.sink.length, 0);
  assert.equal(calls.page.length, 0);
});

test("a submission faster than the floor answers 202 and never calls the sink", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload({ elapsedMs: FEEDBACK_MIN_ELAPSED_MS - 1 })));
  assert.equal(response.status, 202);
  assert.equal(calls.sink.length, 0);
  const atFloor = await handler(post(payload({ elapsedMs: FEEDBACK_MIN_ELAPSED_MS })));
  assert.equal(atFloor.status, 202);
  assert.equal(calls.sink.length, 1);
});

test("the elapsed floor is 800 milliseconds", () => {
  assert.equal(FEEDBACK_MIN_ELAPSED_MS, 800);
});

test("the per-page limiter refuses with 429 and Retry-After", async () => {
  const { handler, calls } = setup({ pageAllow: false });
  const response = await handler(post(payload()));
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "3600");
  assert.equal(calls.sink.length, 0);
  assert.equal(calls.global.length, 0);
  assert.equal(lastOutcome(), "rate-limited");
});

test("the global limiter refuses with 503 and Retry-After", async () => {
  const { handler, calls } = setup({ globalAllow: false });
  const response = await handler(post(payload()));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "3600");
  assert.equal(await outcome(response), '{"error":"busy"}');
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rate-limited");
});

test("the limiters use the named limits and hourly windows", async () => {
  const { handler, calls } = setup();
  await handler(post(payload()));
  const page = only(calls.page);
  const global = only(calls.global);
  assert.equal(page.limit, FEEDBACK_PAGE_LIMIT);
  assert.equal(page.limit, 3);
  assert.equal(page.windowMs, 3_600_000);
  assert.equal(global.limit, FEEDBACK_GLOBAL_LIMIT);
  assert.equal(global.limit, 600);
  assert.equal(global.windowMs, 3_600_000);
});

test("limiter keys hold the ip, version and path and never the message", async () => {
  const { handler, calls } = setup();
  await handler(post(payload()));
  assert.equal(only(calls.page).key, `page:${IP}:v2.37:/admin/users/`);
  assert.equal(only(calls.global).key, "global");
  const keys = [only(calls.page).key, only(calls.global).key].join("\n");
  assert.equal(keys.includes("zebra"), false);
});

test("an IPv6 reader is keyed by its /64", async () => {
  const first = setup({ ip: "2001:db8:1:2:aaaa:bbbb:cccc:dddd" });
  const second = setup({ ip: "2001:DB8:1:2::1" });
  await first.handler(post(payload()));
  await second.handler(post(payload()));
  assert.equal(only(first.calls.page).key, "page:2001:db8:1:2::/64:v2.37:/admin/users/");
  assert.equal(only(second.calls.page).key, only(first.calls.page).key);
});

test("groupIp handles compressed, mapped and unusable addresses", () => {
  assert.equal(groupIp("203.0.113.9"), "203.0.113.9");
  assert.equal(groupIp("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(groupIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(groupIp("::1"), "0:0:0:0::/64");
  assert.equal(groupIp("not an ip, zebra"), "unknown");
  assert.equal(groupIp(null), "unknown");
});

test("a spoofed x-forwarded-for does not change the bucket key", async () => {
  const { handler, calls } = setup();
  await handler(post(payload(), { "x-forwarded-for": "198.51.100.7, 192.0.2.1" }));
  await handler(post(payload(), { "x-forwarded-for": "198.51.100.8" }));
  const [first, second] = calls.page;
  assert.equal(first?.key, `page:${IP}:v2.37:/admin/users/`);
  assert.equal(second?.key, first?.key);
});

test("two requests from the same address share the bucket", async () => {
  const { handler, calls } = setup({ ip: "198.51.100.7" });
  await handler(post(payload()));
  await handler(post(payload({ submission: "zzzzzz99" })));
  assert.equal(calls.page.length, 2);
  assert.equal(calls.page[0]?.key, "page:198.51.100.7:v2.37:/admin/users/");
  assert.equal(calls.page[1]?.key, calls.page[0]?.key);
});

test("an unknown address falls into one shared unknown bucket per page", async () => {
  const { handler, calls } = setup({ ip: undefined });
  await handler(post(payload(), { "x-forwarded-for": IP }));
  assert.equal(only(calls.page).key, "page:unknown:v2.37:/admin/users/");
});

test("the platform's ip helper is the default source, never a request header", async () => {
  const keys: string[] = [];
  const defaults = createFeedbackHandler({
    getReader: () => ({
      read: async () => ({
        manifest: parseManifestItems(items({ enabled: true, muted: [] })),
        fetchedAt: Date.now(),
      }),
    }),
    sink: { submit: async () => ({ commentId: "c1" }) },
    pageLimiter: {
      allow: async (key) => {
        keys.push(key);
        return true;
      },
    },
    globalLimiter: { allow: async () => true },
    allowedOrigins: [ORIGIN],
    basePath: "/docs",
    pageOrigin: ORIGIN,
    pageExists: async () => true,
  });
  await defaults(post(payload(), { "x-forwarded-for": IP }));
  assert.deepEqual(keys, ["page:unknown:v2.37:/admin/users/"]);
  await defaults(post(payload(), { "x-real-ip": "198.51.100.77" }));
  assert.equal(keys[1], "page:198.51.100.77:v2.37:/admin/users/");
});

test("a page that exists is accepted after one lookup", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload()));
  assert.equal(response.status, 202);
  assert.deepEqual(calls.lookup, [{ version: "2.37", path: "/admin/users/" }]);
  assert.equal(calls.sink.length, 1);
});

test("an unknown page is refused with no limiter use, no sink call and no leak", async () => {
  const { handler, calls } = setup({ pageExists: false });
  const response = await handler(post(payload()));
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(JSON.parse(await outcome(response)), { error: "unknown-page" });
  assert.equal(lastOutcome(), "rejected:unknown-page");
  assert.equal(calls.sink.length, 0);
  assert.equal(calls.page.length, 0);
  assert.equal(calls.global.length, 0);
  assertNoLeak();
});

test("a store failure answers 503 with retry-after, no limiter use and no sink call", async () => {
  const { handler, calls } = setup({ lookupThrows: true });
  const response = await handler(post(payload()));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(Number(response.headers.get("retry-after")) > 0, true);
  assert.deepEqual(JSON.parse(await outcome(response)), { error: "upstream-error" });
  assert.equal(calls.sink.length, 0);
  assert.equal(calls.page.length, 0);
  assertNoLeak();
});

test("the page check runs after the origin, referer and mutes checks", async () => {
  const bad = setup({ pageExists: false });
  const origin = await bad.handler(post(payload(), { origin: "https://evil.example" }));
  assert.equal(origin.status, 403);
  const referer = await bad.handler(post(payload(), { referer: "https://coder.com/elsewhere/" }));
  assert.equal(referer.status, 403);
  const muted = setup({
    pageExists: false,
    feedback: { enabled: true, muted: ["/v2.37/admin/users/"] },
  });
  assert.equal((await muted.handler(post(payload()))).status, 403);
  assert.equal(bad.calls.lookup.length, 0);
  assert.equal(muted.calls.lookup.length, 0);
});

test("a honeypot answer is 202 without a page lookup", async () => {
  const { handler, calls } = setup({ pageExists: false });
  const response = await handler(post(payload({ hp: "x" })));
  assert.equal(response.status, 202);
  assert.equal(calls.lookup.length, 0);
});

test("with shared egress the page key drops the ip and the limit rises", async () => {
  const { handler, calls } = setup({ sharedEgress: true });
  await handler(post(payload()));
  const page = only(calls.page);
  assert.equal(page.key, "page:v2.37:/admin/users/");
  assert.equal(page.limit, FEEDBACK_SHARED_EGRESS_PAGE_LIMIT);
  assert.equal(page.limit > FEEDBACK_PAGE_LIMIT, true);
});

test("a rating and its follow-up text are two writes, each calling each limiter once", async () => {
  const { handler, calls } = setup();
  const rating = await handler(post(payload({ message: "", submission: "aaaaaa11" })));
  assert.equal(rating.status, 202);
  const text = await handler(post(payload({ submission: "bbbbbb22", follows: "aaaaaa11" })));
  assert.equal(text.status, 202);
  assert.equal(calls.sink.length, 2);
  assert.equal(calls.page.length, 2);
  assert.equal(calls.global.length, 2);
  const [first, second] = calls.sink;
  assert.equal(first?.body.includes("Follows:"), false);
  assert.equal(second?.body.includes("Follows: submission aaaaaa11"), true);
});

test("the real in-isolate limiter refuses the fourth submission to one page by one reader", async () => {
  const calls: SinkEntry[] = [];
  const manifest = parseManifestItems(items({ enabled: true, muted: [] }));
  const handler = createFeedbackHandler({
    getReader: () => ({ read: async () => ({ manifest, fetchedAt: Date.now() }) }),
    sink: {
      submit: async (submitted) => {
        calls.push(submitted);
        return { commentId: "c" };
      },
    },
    pageLimiter: createRateLimiter(),
    globalLimiter: createRateLimiter(),
    allowedOrigins: [ORIGIN],
    basePath: "/docs",
    pageOrigin: ORIGIN,
    pageExists: async () => true,
    clientIp: () => IP,
  });
  const statuses: number[] = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await handler(post(payload()))).status);
  assert.deepEqual(statuses, [202, 202, 202, 429]);
  assert.equal(calls.length, 3);
});

test("a page.version missing from the manifest is 400", async () => {
  const { handler, calls } = setup();
  const response = await handler(post(payload({ page: { version: "2.99", path: "/admin/" } })));
  assert.equal(response.status, 400);
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "rejected:unknown-version");
});

test("an invalid payload is 400 and the response does not echo it", async () => {
  const { handler, calls } = setup();
  for (const body of [
    payload({ opinion: "zebra-quartz-77" }),
    payload({ extra: MESSAGE }),
    payload({ page: { version: "2.37", path: "/../etc/zebra-quartz-77" } }),
    "{not json zebra-quartz-77",
    "[1,2]",
    "null",
  ]) {
    const response = await handler(post(body));
    assert.equal(response.status, 400);
    assert.equal(await outcome(response), '{"error":"invalid-payload"}');
    assert.equal(lastOutcome(), "rejected:invalid-payload");
  }
  assert.equal(calls.sink.length, 0);
  assertNoLeak();
});

test("a body that is not valid UTF-8 is 400", async () => {
  const { handler } = setup();
  const response = await handler(
    new Request("https://coder.com/docs/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
      },
      body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]),
    }),
  );
  assert.equal(response.status, 400);
});

test("a sink failure is 502 with a fixed body and nothing leaks", async () => {
  const { handler, calls } = setup({
    sinkError: new FeedbackSinkError(`Linear said ${MESSAGE} for ${IP}`),
  });
  const response = await handler(post(payload()));
  assert.equal(response.status, 502);
  assert.equal(await outcome(response), '{"error":"upstream-error"}');
  assert.equal(calls.sink.length, 1);
  assert.equal(lastOutcome(), "upstream-error");
  assertNoLeak("Linear said");
});

test("an unexpected sink exception is also 502 and logs no message text", async () => {
  const { handler } = setup({ sinkError: new TypeError(`boom ${MESSAGE}`) });
  const response = await handler(post(payload()));
  assert.equal(response.status, 502);
  assertNoLeak("boom");
});

test("every response is no-store and none carries Access-Control-Allow-Origin", async () => {
  const requests: Request[] = [
    post(payload()),
    post(payload(), { origin: "https://evil.example" }),
    post(payload(), { "content-type": "text/plain" }),
    post("{bad"),
    new Request("https://coder.com/docs/api/feedback"),
    post(payload({ hp: "x" })),
  ];
  const { handler } = setup();
  const limited = setup({ pageAllow: false }).handler;
  const disabled = setup({ feedback: undefined }).handler;
  const responses = [
    ...(await Promise.all(requests.map((request) => handler(request)))),
    await limited(post(payload())),
    await disabled(post(payload())),
  ];
  for (const response of responses) {
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  }
});

test("each request logs one structured outcome line with no message, ip or header", async () => {
  const { handler } = setup();
  await handler(post(payload()));
  await handler(post(payload(), { origin: "https://evil.example" }));
  assert.equal(infoLines.length, 2);
  for (const line of infoLines) {
    assert.equal(line.startsWith("docs-router: feedback "), true);
    const parsed: unknown = JSON.parse(line.replace(/^docs-router: feedback /, ""));
    assert.equal(typeof parsed, "object");
  }
  assert.equal(lastOutcome(), "rejected:origin");
  assertNoLeak("evil.example", "sec-fetch", "x-forwarded-for");
});

test("the outcome is always one of the known values", async () => {
  const known = /^(accepted|rejected:[a-z-]+|rate-limited|disabled|upstream-error)$/;
  const cases: Array<[Options, Request]> = [
    [{}, post(payload())],
    [{}, post(payload(), { "content-type": "text/plain" })],
    [{ pageAllow: false }, post(payload())],
    [{ feedback: undefined }, post(payload())],
    [{ sinkError: new Error("x") }, post(payload())],
  ];
  for (const [options, request] of cases) {
    await setup(options).handler(request);
    assert.match(lastOutcome(), known);
  }
});

test("a manifest that reads once and then throws does not escape and uses one snapshot", async () => {
  const { handler, calls } = setup({ readerOnce: true });
  const response = await handler(post(payload()));
  assert.equal(response.status, 202);
  assert.equal(calls.sink.length, 1);
  assert.equal(lastOutcome(), "accepted");
});

test("a limiter that throws is 503 upstream-error with an outcome line", async () => {
  const { handler, calls } = setup({ limiterThrows: true });
  const response = await handler(post(payload()));
  assert.equal(response.status, 503);
  assert.equal(await outcome(response), '{"error":"upstream-error"}');
  assert.equal(calls.sink.length, 0);
  assert.equal(lastOutcome(), "upstream-error");
  assertNoLeak("limiter down");
});

test("a tag version is accepted and titled with its canonical segment", async () => {
  const { handler, calls } = setup({ tag: true });
  const response = await handler(post(payload({ page: { version: "2.36.1", path: "/admin/" } })));
  assert.equal(response.status, 202);
  const written = only(calls.sink);
  assert.equal(written.title, "Feedback: /@v2.36.1/admin/");
  assert.equal(written.body.includes("Page: https://coder.com/docs/@v2.36.1/admin/"), true);
});

test("the page URL uses the page origin, not the first allowed origin", async () => {
  const { handler, calls } = setup({
    allowedOrigins: ["https://preview.example", ORIGIN],
    pageOrigin: "https://docs.example",
  });
  await handler(post(payload(), { origin: ORIGIN }));
  assert.equal(only(calls.sink).body.includes("Page: https://docs.example/docs/v2.37/"), true);
});

test("a path with and without its trailing slash hits one mute, one bucket and one title", async () => {
  const { handler, calls } = setup({ feedback: { enabled: true, muted: ["/v2.37/admin/users"] } });
  for (const path of ["/admin/users", "/admin/users/"]) {
    const response = await handler(post(payload({ page: { version: "2.37", path } })));
    assert.equal(response.status, 403, path);
  }
  const open = setup();
  for (const path of ["/admin/other", "/admin/other/"]) {
    await open.handler(post(payload({ page: { version: "2.37", path } })));
  }
  const [first, second] = open.calls.page;
  assert.equal(first?.key, `page:${IP}:v2.37:/admin/other/`);
  assert.equal(second?.key, first?.key);
  const [a, b] = open.calls.sink;
  assert.equal(a?.title, "Feedback: /v2.37/admin/other/");
  assert.equal(b?.title, a?.title);
  assert.equal(calls.sink.length, 0);
});

test("a muted entry with a trailing slash mutes the page requested without one", async () => {
  const { handler } = setup({ feedback: { enabled: true, muted: ["/v2.37/admin/users/"] } });
  const response = await handler(
    post(payload({ page: { version: "2.37", path: "/admin/users" } })),
  );
  assert.equal(response.status, 403);
});

const refererTo = (path: string, origin = ORIGIN) => ({ referer: `${origin}${path}` });

test("a same-origin Referer that matches the claimed page passes", async () => {
  const { handler } = setup();
  for (const path of ["/docs/v2.37/admin/users/", "/docs/v2.37/admin/users"]) {
    const response = await handler(post(payload(), refererTo(path)));
    assert.equal(response.status, 202, path);
  }
});

test("a Referer on the root-served mainline matches without its version segment", async () => {
  const { handler } = setup();
  const response = await handler(post(payload(), refererTo("/docs/admin/users/")));
  assert.equal(response.status, 202);
  const other = await handler(post(payload(), refererTo("/docs/admin/other/")));
  assert.equal(other.status, 403);
});

test("an absent Referer passes", async () => {
  const { handler } = setup();
  const response = await handler(post(payload()));
  assert.equal(response.status, 202);
});

test("a Referer for another page or version is 403 rejected:referer", async () => {
  const { handler, calls } = setup();
  for (const path of [
    "/docs/v2.37/admin/other/",
    "/docs/@main/admin/users/",
    "/other/v2.37/admin/users/",
  ]) {
    const response = await handler(post(payload(), refererTo(path)));
    assert.equal(response.status, 403, path);
    assert.equal(lastOutcome(), "rejected:referer");
  }
  assert.equal(calls.sink.length, 0);
});

test("a cross-origin or unparseable Referer is 403", async () => {
  const { handler } = setup();
  for (const referer of [
    "https://evil.example/docs/v2.37/admin/users/",
    "not a url",
    "https://coder.com.evil.example/docs/v2.37/admin/users/",
  ]) {
    const response = await handler(post(payload(), { referer }));
    assert.equal(response.status, 403, referer);
    assert.equal(lastOutcome(), "rejected:referer");
  }
});

test("the outcome line carries timestamp, version, path, kind and comment id, never message, ip or headers", async () => {
  const { handler } = setup();
  await handler(post(payload()));
  const line = lastLine();
  assert.equal(line.outcome, "accepted");
  assert.equal(line.version, "2.37");
  assert.equal(line.path, "/admin/users/");
  assert.equal(line.kind, "page");
  assert.equal(line.commentId, "c1");
  assert.equal(Number.isNaN(Date.parse(String(line.ts))), false);
  assertNoLeak();
});

test("a rejected request logs only values that passed validation", async () => {
  const { handler } = setup();
  await handler(post(payload({ opinion: "zebra-quartz-77" })));
  const line = lastLine();
  assert.equal(line.outcome, "rejected:invalid-payload");
  assert.equal(line.version, undefined);
  assert.equal(line.path, undefined);
  await handler(post(payload(), { origin: "https://evil.example" }));
  assert.equal(lastLine().version, undefined);
});

test("redactions are logged as kinds, never quoted", async () => {
  const { handler, calls } = setup();
  const secret = "ghp_" + "a".repeat(36);
  await handler(post(payload({ message: `my token is ${secret}` })));
  assert.equal(only(calls.sink).body.includes(secret), false);
  const line = lastLine();
  assert.deepEqual(line.redactions, ["GitHub"]);
  assertNoLeak(secret, "my token");
});

test("both limiters receive the request's headers for the firewall", async () => {
  const { handler, calls } = setup();
  await handler(post(payload(), { host: "coder.com" }));
  assert.equal(only(calls.page).host, "coder.com");
  assert.equal(only(calls.global).host, "coder.com");
});
