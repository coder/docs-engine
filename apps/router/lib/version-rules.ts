import {
  MAX_VERSION_REDIRECTS_BYTES,
  VERSION_REDIRECTS_KEY,
  type VersionRedirect,
  parseVersionRedirectsArtifact,
} from "@coder/docs-manifest";
import { type ArchiveDeps, readArchiveText } from "./archive";
import { createPrefixCache } from "./prefix-cache";

/** How long "this prefix has no rules object" is believed; a republish adds one under the same key. */
export const ABSENT_TTL_MS = 60_000;

/** How long a present rules object is kept; a forced republish rewrites it under the same key. */
export const PRESENT_TTL_MS = 10 * 60_000;

/**
 * Loads a version's own redirects, once per archive prefix. A present object
 * is kept for `PRESENT_TTL_MS`, and so is an oversized one (null), so a bad
 * object is not fetched again every minute; an absent or unparseable one (null)
 * is asked about again after `ABSENT_TTL_MS`. A store failure is not cached and
 * rejects, so the caller can answer with a response the edge does not keep.
 */
export function createVersionRules(deps: {
  archive: () => ArchiveDeps;
  now?: () => number;
}): (deployment: string) => Promise<VersionRedirect[] | null> {
  return createPrefixCache<VersionRedirect[] | null>({
    now: deps.now,
    load: async (deployment) => {
      // Not the request's own signal: the read is shared by every request that waits on it.
      const read = await readArchiveText(
        deployment,
        VERSION_REDIRECTS_KEY,
        MAX_VERSION_REDIRECTS_BYTES,
        new Request(new URL("/", deployment)),
        deps.archive(),
      );
      if (read.kind === "absent" || read.kind === "not-modified") {
        return { value: null, ttlMs: ABSENT_TTL_MS };
      }
      if (read.kind === "too-large") {
        console.error(
          `docs-router: version redirects object is over the size cap at ${new URL(deployment).pathname} (reported size ${read.reportedSize})`,
        );
        return { value: null, ttlMs: PRESENT_TTL_MS };
      }
      try {
        return { value: parseVersionRedirectsArtifact(read.text), ttlMs: PRESENT_TTL_MS };
      } catch (error) {
        console.error("docs-router: version redirects object is invalid", error);
        return { value: null, ttlMs: ABSENT_TTL_MS };
      }
    },
  });
}
