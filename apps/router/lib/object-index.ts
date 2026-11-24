import { MAX_OBJECT_INDEX_BYTES, OBJECT_INDEX_KEY, parseObjectIndex } from "@coder/docs-manifest";
import { type ArchiveDeps, type ArchiveTextRead, readArchiveText } from "./archive";
import { createPrefixCache } from "./prefix-cache";

/**
 * How long a version's index, or its absence, is believed: the publisher
 * rewrites it in place when it republishes the previous mainline under its
 * version segment, so a new key is refused for at most this long after that.
 */
export const INDEX_TTL_MS = 60_000;

/** How long a failed read of a version's index waits before the next attempt. */
export const INDEX_ERROR_TTL_MS = 10_000;

/** How long an index over the size cap is kept as unknown, so it is not fetched again every minute. */
export const INDEX_TOO_LARGE_TTL_MS = 10 * 60_000;

/** How many versions' key sets an instance holds at once, least recently used dropped first; versions without one are not counted. */
export const MAX_CACHED_INDEXES = 8;

export type ObjectIndex = (deployment: string) => Promise<ReadonlySet<string> | null>;

type Loaded = { keys: ReadonlySet<string>; etag: string } | null;

/**
 * The keys each version's archive holds, from the `_objects.json` its upload
 * writes once every object is in place, read once per prefix and asked again
 * every `INDEX_TTL_MS` with the last copy's ETag, so an unchanged index is not
 * sent again. Null means unknown, and the caller reads the store as it would
 * without an index: a version published before the index existed, an index
 * over the size cap or in a format this router does not read, and a store
 * failure reading it. A failed refresh keeps the keys it had. Never rejects.
 */
export function createObjectIndex(deps: {
  archive: () => ArchiveDeps;
  now?: () => number;
}): ObjectIndex {
  const loaded = createPrefixCache<Loaded>({
    now: deps.now,
    maxEntries: MAX_CACHED_INDEXES,
    counts: (value) => value !== null,
    load: async (deployment, previous) => {
      // Fails open, unlike the rest of the router: refusing every key would take an older version offline.
      let read: ArchiveTextRead;
      try {
        read = await readArchiveText(
          deployment,
          OBJECT_INDEX_KEY,
          MAX_OBJECT_INDEX_BYTES,
          new Request(new URL("/", deployment)),
          deps.archive(),
          previous?.etag || undefined,
        );
      } catch (error) {
        console.error("docs-router: object index read failed", error);
        return { value: previous ?? null, ttlMs: INDEX_ERROR_TTL_MS };
      }
      if (read.kind === "not-modified") return { value: previous ?? null, ttlMs: INDEX_TTL_MS };
      if (read.kind === "absent") return { value: null, ttlMs: INDEX_TTL_MS };
      if (read.kind === "too-large") {
        console.error(
          `docs-router: object index is over the size cap at ${new URL(deployment).pathname} (reported size ${read.reportedSize})`,
        );
        return { value: null, ttlMs: INDEX_TOO_LARGE_TTL_MS };
      }
      try {
        const keys = new Set(Object.keys(parseObjectIndex(read.text)));
        return { value: { keys, etag: read.etag }, ttlMs: INDEX_TTL_MS };
      } catch (error) {
        console.error("docs-router: object index is invalid", error);
        return { value: null, ttlMs: INDEX_TTL_MS };
      }
    },
  });
  return async (deployment) => (await loaded(deployment))?.keys ?? null;
}
