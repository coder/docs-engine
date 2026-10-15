import { type VersionRedirect, parseVersionRedirectsArtifact } from "@coder/docs-manifest";
import { type ArchiveDeps, readVersionRedirectsText } from "./archive";

/** How long "this prefix has no rules object" is believed; a republish adds one under the same key. */
export const ABSENT_TTL_MS = 60_000;

/** How long a present rules object is kept; a forced republish rewrites it under the same key. */
export const PRESENT_TTL_MS = 10 * 60_000;

type Loaded = { rules: VersionRedirect[] | null; expires: number };

/**
 * Loads a version's own redirects, once per archive prefix. A present object
 * is kept for `PRESENT_TTL_MS`; an absent or unreadable one (null) is asked
 * about again after `ABSENT_TTL_MS`. A store failure is not cached and
 * rejects, so the caller can answer with a response the edge does not keep.
 */
export function createVersionRules(deps: {
  archive: () => ArchiveDeps;
  now?: () => number;
}): (deployment: string) => Promise<VersionRedirect[] | null> {
  const now = deps.now ?? Date.now;
  const loaded = new Map<string, Promise<Loaded>>();

  async function load(deployment: string): Promise<Loaded> {
    // Not the request's own signal: the read is shared by every request that waits on it.
    const text = await readVersionRedirectsText(
      deployment,
      new Request(new URL("/", deployment)),
      deps.archive(),
    );
    if (text === null) return { rules: null, expires: now() + ABSENT_TTL_MS };
    try {
      return { rules: parseVersionRedirectsArtifact(text), expires: now() + PRESENT_TTL_MS };
    } catch (error) {
      console.error("docs-router: version redirects object is invalid", error);
      return { rules: null, expires: now() + ABSENT_TTL_MS };
    }
  }

  return async (deployment) => {
    const key = new URL(deployment).pathname;
    const cached = loaded.get(key);
    if (cached) {
      const settled = await cached;
      if (settled.expires > now()) return settled.rules;
      if (loaded.get(key) === cached) loaded.delete(key);
    }
    let entry = loaded.get(key);
    if (!entry) {
      const started = load(deployment);
      entry = started;
      loaded.set(key, started);
      started.catch(() => {
        if (loaded.get(key) === started) loaded.delete(key);
      });
    }
    return (await entry).rules;
  };
}
