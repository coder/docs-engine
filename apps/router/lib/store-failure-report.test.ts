import assert from "node:assert/strict";
import { test } from "node:test";
import type { ErrorEvent } from "@sentry/nextjs";
import { StoreTimeoutError } from "./archive.js";
import {
  STORE_FAILURE_FINGERPRINT,
  STORE_FAILURE_FLUSH_TIMEOUT_MS,
  STORE_FAILURE_MESSAGE,
  type StoreFailureEvent,
  type StoreFailureReporterDeps,
  createStoreFailureReporter,
  scrubStoreFailureEvent,
  sentryServerOptions,
  storeFailureStatus,
} from "./store-failure-report.js";

function recorder(overrides: Partial<StoreFailureReporterDeps> = {}) {
  const captured: { message: string; event: StoreFailureEvent }[] = [];
  const flushes: number[] = [];
  const tasks: (() => Promise<unknown>)[] = [];
  let now = 0;
  const report = createStoreFailureReporter({
    enabled: true,
    capture: (message, event) => {
      captured.push({ message, event });
    },
    flush: async (timeoutMs) => {
      flushes.push(timeoutMs);
      return true;
    },
    after: (task) => {
      tasks.push(task);
    },
    now: () => now,
    region: "iad1",
    ...overrides,
  });
  return {
    report,
    captured,
    flushes,
    tasks,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const blobError = (status: string) => new Error(`Vercel Blob: Failed to fetch blob: ${status}`);

test("store.status is the Blob error's status, timeout for the router's own timeout, else unknown", () => {
  assert.equal(storeFailureStatus(blobError("403 Forbidden")), "403");
  assert.equal(storeFailureStatus(blobError("500 Internal Server Error")), "500");
  assert.equal(storeFailureStatus(new StoreTimeoutError(10_000)), "timeout");
  assert.equal(storeFailureStatus(new TypeError("fetch failed")), "unknown");
  assert.equal(storeFailureStatus("not an error"), "unknown");
});

test("both kinds of failure share one fixed fingerprint and message, with their own tags", () => {
  const { report, captured } = recorder();
  report("archive-read", blobError("403 Forbidden"));
  report("not-found-page-read", new StoreTimeoutError(10_000));
  assert.equal(captured.length, 2);
  for (const { message, event } of captured) {
    assert.equal(message, STORE_FAILURE_MESSAGE);
    assert.deepEqual(event.fingerprint, STORE_FAILURE_FINGERPRINT);
    assert.equal(event.level, "error");
  }
  assert.deepEqual(captured[0]?.event.tags, {
    "failure.kind": "archive-read",
    "store.status": "403",
    "vercel.region": "iad1",
  });
  assert.deepEqual(captured[1]?.event.tags, {
    "failure.kind": "not-found-page-read",
    "store.status": "timeout",
    "vercel.region": "iad1",
  });
});

test("the region tag is left out when the region is unknown", () => {
  const { report, captured } = recorder({ region: undefined });
  report("archive-read", new TypeError("fetch failed"));
  assert.deepEqual(captured[0]?.event.tags, {
    "failure.kind": "archive-read",
    "store.status": "unknown",
  });
});

test("one event per kind per minute: repeats are dropped, another kind is sent, and a minute later it is sent again", () => {
  const { report, captured, advance } = recorder();
  report("archive-read", blobError("403 Forbidden"));
  advance(59_999);
  report("archive-read", blobError("403 Forbidden"));
  assert.equal(captured.length, 1);
  report("not-found-page-read", blobError("403 Forbidden"));
  assert.equal(captured.length, 2);
  advance(1);
  report("archive-read", blobError("500 Internal Server Error"));
  assert.equal(captured.length, 3);
  assert.equal(captured[2]?.event.tags["store.status"], "500");
});

test("each sent event is flushed after the response, with a short timeout", async () => {
  const { report, tasks, flushes } = recorder();
  report("archive-read", blobError("403 Forbidden"));
  report("archive-read", blobError("403 Forbidden"));
  assert.equal(tasks.length, 1);
  assert.deepEqual(flushes, []);
  await tasks[0]?.();
  assert.deepEqual(flushes, [STORE_FAILURE_FLUSH_TIMEOUT_MS]);
  assert.ok(STORE_FAILURE_FLUSH_TIMEOUT_MS <= 2_000);
});

test("the event carries no part of the key, the path or the error's own message", () => {
  const hostile = "versions/2.36/abc/@2.36/<script>alert(1)</script>/index.html?token=secret";
  const { report, captured } = recorder();
  report(
    "archive-read",
    new TypeError(`fetch failed for https://x.blob.vercel-storage.com/${hostile}`),
  );
  const sent = JSON.stringify(captured);
  for (const fragment of [
    "script",
    "token",
    "secret",
    "versions/",
    "blob.vercel-storage",
    "fetch failed",
  ]) {
    assert.ok(!sent.includes(fragment), fragment);
  }
  assert.deepEqual(captured[0]?.event.extra, { errorClass: "TypeError" });
});

test("an error class name that is not a plain identifier is not sent", () => {
  const { report, captured } = recorder();
  const odd = new Error("x");
  odd.name = "<b>evil</b>";
  report("archive-read", odd);
  assert.deepEqual(captured[0]?.event.extra, { errorClass: "unknown" });
});

test("a capture, flush or after that throws never reaches the caller", async () => {
  const throwingCapture = recorder({
    capture: () => {
      throw new Error("sdk broke");
    },
  });
  assert.doesNotThrow(() => throwingCapture.report("archive-read", blobError("403 Forbidden")));
  const throwingAfter = recorder({
    after: () => {
      throw new Error("outside a request");
    },
  });
  assert.doesNotThrow(() => throwingAfter.report("archive-read", blobError("403 Forbidden")));
  assert.equal(throwingAfter.captured.length, 1);
  const rejecting = recorder({ flush: () => Promise.reject(new Error("network")) });
  rejecting.report("archive-read", blobError("403 Forbidden"));
  await rejecting.tasks[0]?.();
});

test("a disabled reporter captures, schedules and flushes nothing", () => {
  const { report, captured, tasks } = recorder({ enabled: false });
  report("archive-read", blobError("403 Forbidden"));
  report("not-found-page-read", blobError("403 Forbidden"));
  assert.equal(captured.length, 0);
  assert.equal(tasks.length, 0);
});

test("Sentry is configured only when SENTRY_DSN is set, without tracing", () => {
  assert.equal(sentryServerOptions({}), null);
  assert.equal(sentryServerOptions({ SENTRY_DSN: "" }), null);
  const options = sentryServerOptions({
    SENTRY_DSN: "https://key@o1.ingest.sentry.io/1",
    VERCEL_ENV: "production",
    VERCEL_GIT_COMMIT_SHA: "abc123",
  });
  assert.equal(options?.dsn, "https://key@o1.ingest.sentry.io/1");
  assert.equal(options?.environment, "production");
  assert.equal(options?.release, "abc123");
  assert.equal(options !== null && "tracesSampleRate" in options, false);
  assert.equal(options !== null && "tracesSampler" in options, false);
  assert.deepEqual(options?.dataCollection, {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
  });
  assert.equal(options?.beforeBreadcrumb?.({ message: "docs-router: archive read retry" }), null);
  const integrations = options?.integrations;
  assert.equal(typeof integrations, "function");
  if (typeof integrations === "function") {
    const kept = integrations([{ name: "ProcessSession" }, { name: "Http" }]);
    assert.deepEqual(
      kept.map(({ name }) => name),
      ["Http"],
    );
  }
  const local = sentryServerOptions({ SENTRY_DSN: "https://key@o1.ingest.sentry.io/1" });
  assert.equal(local?.environment, "development");
  assert.equal(local?.release, undefined);
});

test("an outgoing event keeps only the report's own fields, and any other event is dropped", () => {
  const event: ErrorEvent = {
    type: undefined,
    event_id: "e1",
    message: STORE_FAILURE_MESSAGE,
    level: "error",
    fingerprint: [...STORE_FAILURE_FINGERPRINT],
    tags: { "failure.kind": "archive-read", "store.status": "403" },
    extra: { errorClass: "Error" },
    environment: "production",
    release: "abc123",
    timestamp: 1,
    platform: "node",
    request: {
      url: "https://docs.example/@2.36/<script>?token=secret",
      query_string: "token=secret",
    },
    breadcrumbs: [{ message: "docs-router: archive read retry (key versions/<script>)" }],
    user: { ip_address: "1.2.3.4" },
    transaction: "GET /@2.36/<script>",
    server_name: "host",
    contexts: { trace: { trace_id: "t", span_id: "s" } },
  };
  const scrubbed = scrubStoreFailureEvent(event);
  assert.deepEqual(scrubbed, {
    type: undefined,
    event_id: "e1",
    message: STORE_FAILURE_MESSAGE,
    level: "error",
    fingerprint: [...STORE_FAILURE_FINGERPRINT],
    tags: { "failure.kind": "archive-read", "store.status": "403" },
    extra: { errorClass: "Error" },
    environment: "production",
    release: "abc123",
    timestamp: 1,
    platform: "node",
  });
  assert.equal(scrubStoreFailureEvent({ type: undefined, message: "Unhandled rejection" }), null);
  assert.equal(scrubStoreFailureEvent({ type: undefined, fingerprint: ["something-else"] }), null);
});
