import { type ReleaseSchedule, parseReleaseSchedule } from "@coder/docs-config";

const CACHEABLE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": CACHEABLE,
  "cdn-cache-control": CACHEABLE,
  "access-control-allow-origin": "*",
};

export interface ReleasesHandlerDeps {
  /** Fetch a fresh schedule from GitHub; throws on failure. */
  load: () => Promise<ReleaseSchedule>;
  /** How long a fetched schedule is served before the next request refetches it. */
  ttlMs?: number;
  /** How long after a failed fetch the next one may start, so an outage is not retried on every request. */
  retryMs?: number;
  now?: () => number;
}

/**
 * `/releases.json`: the release schedule the docs pages refresh their
 * build-time table from. One GitHub fetch per isolate per `ttlMs`, shared by
 * concurrent requests; a failed refresh keeps serving the last good copy and
 * is not retried for `retryMs`, and with no copy at all the answer is a 503
 * that is never cached, so a page keeps the table it was built with.
 */
export function createReleasesHandler(deps: ReleasesHandlerDeps): () => Promise<Response> {
  const ttlMs = deps.ttlMs ?? 60 * 60 * 1000;
  const retryMs = deps.retryMs ?? 60 * 1000;
  const now = deps.now ?? Date.now;
  let failedAt = Number.NEGATIVE_INFINITY;
  let good: { schedule: ReleaseSchedule; fetchedAt: number } | undefined;
  let pending: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    pending ??= deps
      .load()
      .then((schedule) => {
        good = { schedule: parseReleaseSchedule(schedule), fetchedAt: now() };
      })
      .catch((error: unknown) => {
        failedAt = now();
        console.error(
          good
            ? "docs-router: release schedule refresh failed, serving the last good copy"
            : "docs-router: /releases.json has no schedule to serve",
          error,
        );
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  return async () => {
    const due = !good || now() - good.fetchedAt >= ttlMs;
    if (due && now() - failedAt >= retryMs) await refresh();
    if (!good) {
      return new Response(JSON.stringify({ error: "release schedule unavailable" }), {
        status: 503,
        headers: { ...HEADERS, "cache-control": "no-store", "cdn-cache-control": "no-store" },
      });
    }
    return new Response(JSON.stringify(good.schedule), { status: 200, headers: HEADERS });
  };
}
