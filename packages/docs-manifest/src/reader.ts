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
  now?: () => number;
  /** Called when a refresh fails while a previous snapshot is still served. */
  onError?: (error: unknown) => void;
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
 */
export function createManifestReader(options: ManifestReaderOptions): ManifestReader {
  const ttlMs = options.ttlMs ?? 60_000;
  const now = options.now ?? Date.now;
  let snapshot: ManifestSnapshot | undefined;
  let inFlight: Promise<ManifestSnapshot> | undefined;

  async function refresh(): Promise<ManifestSnapshot> {
    const items = await options.getAll();
    const fresh = { manifest: parseManifestItems(items), fetchedAt: now() };
    snapshot = fresh;
    return fresh;
  }

  return {
    async read() {
      if (snapshot && now() - snapshot.fetchedAt < ttlMs) return snapshot;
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
