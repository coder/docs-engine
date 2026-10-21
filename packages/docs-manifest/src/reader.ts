import { type Manifest, parseManifestItems } from "./items.js";

export interface ManifestSnapshot {
  manifest: Manifest;
  /** Milliseconds since the epoch when the store was last fetched successfully. */
  fetchedAt: number;
}

export interface ManifestReaderOptions {
  /** One call returns every item; `client.getAll()` from `@vercel/global-config` fits. */
  getAll: () => Promise<Record<string, unknown>>;
  /** Refresh interval; defaults to 60 seconds. */
  ttlMs?: number;
  /**
   * Minimum time to wait after a failed refresh before trying again; defaults
   * to 10 seconds. Reads inside this window skip the fetch entirely: they
   * return the stale snapshot if one exists, or rethrow the last error if
   * none does yet. This is what keeps a store outage from turning into one
   * failing fetch per request.
   */
  retryAfterMs?: number;
  now?: () => number;
  /** Called when a refresh fails while a previous snapshot is still served. */
  onError?: (error: unknown) => void;
  /** Called for each malformed item, which keeps its last good value, or is skipped on a cold start. */
  onInvalidItem?: (key: string, error: unknown) => void;
}

export interface ManifestReader {
  read(): Promise<ManifestSnapshot>;
}

/**
 * A per-isolate cache over the store. The first read fetches; later reads
 * within the ttl return the cached snapshot; after the ttl one fetch refreshes
 * it, shared by every concurrent caller. A failed refresh keeps serving the
 * last good snapshot so a store outage degrades to stale routing, never to a
 * site-wide 404; only a failure before any snapshot exists propagates.
 * Likewise one malformed item keeps its value from the last good snapshot.
 * After a failed refresh, no new refresh is attempted until `retryAfterMs`
 * has passed, so a store outage costs one failing fetch per `retryAfterMs`
 * rather than one per request.
 */
export function createManifestReader(options: ManifestReaderOptions): ManifestReader {
  const ttlMs = options.ttlMs ?? 60_000;
  const retryAfterMs = options.retryAfterMs ?? 10_000;
  const now = options.now ?? Date.now;
  let snapshot: ManifestSnapshot | undefined;
  let inFlight: Promise<ManifestSnapshot> | undefined;
  let lastFailure: { at: number; error: unknown } | undefined;

  async function refresh(): Promise<ManifestSnapshot> {
    try {
      const items = await options.getAll();
      const fresh = {
        manifest: parseManifestItems(items, {
          onInvalidItem: options.onInvalidItem,
          previous: snapshot?.manifest,
        }),
        fetchedAt: now(),
      };
      snapshot = fresh;
      lastFailure = undefined;
      return fresh;
    } catch (error) {
      lastFailure = { at: now(), error };
      throw error;
    }
  }

  return {
    async read() {
      if (snapshot && now() - snapshot.fetchedAt < ttlMs) return snapshot;
      if (lastFailure && now() - lastFailure.at < retryAfterMs) {
        if (snapshot) return snapshot;
        throw lastFailure.error;
      }
      if (!inFlight) {
        inFlight = refresh().finally(() => {
          inFlight = undefined;
        });
      }
      try {
        return await inFlight;
      } catch (error) {
        if (!snapshot) throw error;
        options.onError?.(error);
        return snapshot;
      }
    },
  };
}
