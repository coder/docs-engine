/** What a load settles to: the value, and how long it is kept. */
export type PrefixLoad<T> = { value: T; ttlMs: number };

type Entry<T> = { value: T; expires: number };

/**
 * A value loaded once per archive prefix and kept for the TTL its load chose.
 * Requests that arrive while a load is running share it. A load that rejects
 * is not cached and rejects every request waiting on it. `load` is given the
 * value an expired entry held, so it can keep it when a refresh fails. With
 * `maxEntries`, the least recently used prefix is dropped once more are held.
 */
export function createPrefixCache<T>(options: {
  load: (deployment: string, previous: T | undefined) => Promise<PrefixLoad<T>>;
  now?: () => number;
  maxEntries?: number;
}): (deployment: string) => Promise<T> {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? Number.POSITIVE_INFINITY;
  const entries = new Map<string, Promise<Entry<T>>>();

  const use = (key: string, entry: Promise<Entry<T>>): void => {
    entries.delete(key);
    entries.set(key, entry);
    for (const oldest of entries.keys()) {
      if (entries.size <= maxEntries) break;
      entries.delete(oldest);
    }
  };

  return async (deployment) => {
    const key = new URL(deployment).pathname;
    let previous: T | undefined;
    const cached = entries.get(key);
    if (cached) {
      const settled = await cached;
      if (settled.expires > now()) {
        if (entries.get(key) === cached) use(key, cached);
        return settled.value;
      }
      previous = settled.value;
      if (entries.get(key) === cached) entries.delete(key);
    }
    let entry = entries.get(key);
    if (!entry) {
      const started = options
        .load(deployment, previous)
        .then(({ value, ttlMs }) => ({ value, expires: now() + ttlMs }));
      entry = started;
      started.catch(() => {
        if (entries.get(key) === started) entries.delete(key);
      });
    }
    use(key, entry);
    return (await entry).value;
  };
}
