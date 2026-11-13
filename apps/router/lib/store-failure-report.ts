import type { ErrorEvent, NodeOptions } from "@sentry/nextjs";
import { StoreTimeoutError, storeStatusOf } from "./archive";

export type StoreFailureKind = "archive-read" | "not-found-page-read";

/** One fingerprint for every store read failure, so a burst is one Sentry issue with a count. */
export const STORE_FAILURE_FINGERPRINT: readonly string[] = ["docs-router-store-read-failure"];
export const STORE_FAILURE_MESSAGE = "docs-router: store read failed";
export const STORE_FAILURE_THROTTLE_MS = 60_000;
export const STORE_FAILURE_FLUSH_TIMEOUT_MS = 2_000;

export interface StoreFailureEvent {
  level: "error";
  fingerprint: string[];
  tags: Record<string, string>;
  extra: { errorClass: string };
}

export interface StoreFailureReporterDeps {
  /** False when `SENTRY_DSN` is unset: nothing is captured or flushed. */
  enabled: boolean;
  capture: (message: string, event: StoreFailureEvent) => void;
  flush: (timeoutMs: number) => Promise<unknown>;
  /** Next's `after`, so the flush outlives the response on Vercel. */
  after: (task: () => Promise<unknown>) => void;
  now?: () => number;
  /** `VERCEL_REGION`. */
  region?: string;
}

export type StoreFailureReporter = (kind: StoreFailureKind, error: unknown) => void;

/** The store's HTTP status, `timeout` for the router's own timeout, else `unknown`. */
export function storeFailureStatus(error: unknown): string {
  if (error instanceof StoreTimeoutError) return "timeout";
  const status = storeStatusOf(error);
  return status === null ? "unknown" : String(status);
}

// Only the class name leaves the router: a message can carry the key or the store URL.
function errorClassOf(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : "unknown";
}

/** Reports store read failures, at most one per kind per minute per instance, and never throws. */
export function createStoreFailureReporter(deps: StoreFailureReporterDeps): StoreFailureReporter {
  const now = deps.now ?? Date.now;
  const lastSent = new Map<StoreFailureKind, number>();
  return (kind, error) => {
    if (!deps.enabled) return;
    try {
      const at = now();
      if (at - (lastSent.get(kind) ?? Number.NEGATIVE_INFINITY) < STORE_FAILURE_THROTTLE_MS) return;
      lastSent.set(kind, at);
      const tags: Record<string, string> = {
        "failure.kind": kind,
        "store.status": storeFailureStatus(error),
      };
      if (deps.region) tags["vercel.region"] = deps.region;
      deps.capture(STORE_FAILURE_MESSAGE, {
        level: "error",
        fingerprint: [...STORE_FAILURE_FINGERPRINT],
        tags,
        extra: { errorClass: errorClassOf(error) },
      });
      deps.after(() => deps.flush(STORE_FAILURE_FLUSH_TIMEOUT_MS).catch(() => false));
    } catch {
      // Reporting must never change the response.
    }
  };
}

const KEPT_FIELDS = [
  "type",
  "event_id",
  "message",
  "level",
  "fingerprint",
  "tags",
  "extra",
  "environment",
  "release",
  "timestamp",
  "platform",
] as const;

function isStoreFailureEvent(event: ErrorEvent): boolean {
  const fingerprint = event.fingerprint ?? [];
  return (
    fingerprint.length === STORE_FAILURE_FINGERPRINT.length &&
    fingerprint.every((part, index) => part === STORE_FAILURE_FINGERPRINT[index])
  );
}

/** Sends a store failure report with only its own fields (no request, breadcrumbs or user) and drops every other event. */
export function scrubStoreFailureEvent(event: ErrorEvent): ErrorEvent | null {
  if (!isStoreFailureEvent(event)) return null;
  const kept: ErrorEvent = { type: undefined };
  for (const field of KEPT_FIELDS) {
    if (field in event) Object.assign(kept, { [field]: event[field] });
  }
  return kept;
}

/** The server SDK's options, or null when `SENTRY_DSN` is unset; tracing stays off. */
export function sentryServerOptions(env: Record<string, string | undefined>): NodeOptions | null {
  const dsn = env.SENTRY_DSN;
  if (!dsn) return null;
  return {
    dsn,
    environment: env.VERCEL_ENV || "development",
    release: env.VERCEL_GIT_COMMIT_SHA || undefined,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    // Release-health sessions would send one envelope per cold start.
    integrations: (defaults) =>
      defaults.filter((integration) => integration.name !== "ProcessSession"),
    beforeBreadcrumb: () => null,
    beforeSend: scrubStoreFailureEvent,
  };
}
