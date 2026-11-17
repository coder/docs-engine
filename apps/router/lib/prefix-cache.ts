/** What a load settles to: the value, and how long it is kept. */
export type PrefixLoad<T> = { value: T; ttlMs: number };

type Entry<T> = { value: T; expires: number };

/**
 * A value loaded once per archive prefix and kept for the TTL its load chose.
 * Requests that arrive while a load is running share it. A load that rejects
 * is not cached and rejects every request waiting on it. `load` is given the
 * value an expired entry held, so it can keep it when a refresh fails. With
 * `maxEntries`, the least recently used prefix is dropped once more are held;
 * with `counts` as well, only settled values it accepts are held to the bound.
 */
export function createPrefixCache<T>(options: {
  load: (deployment: string, previous: T | undefined) => Promise<PrefixLoad<T>>;
  now?: () => number;
  maxEntries?: number;
  counts?: (value: T) => boolean;
}): (deployment: string) => Promise<T> {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? Number.POSITIVE_INFINITY;
  const entries = new Map<string, Promise<Entry<T>>>();
  const counted = options.counts ? new Set<string>() : undefined;

  const drop = (key: string): void => {
    entries.delete(key);
    counted?.delete(key);
  };

  const evict = (): void => {
    const held = counted ?? entries;
    for (const oldest of entries.keys()) {
      if (held.size <= maxEntries) break;
      if (!counted || counted.has(oldest)) drop(oldest);
    }
  };

  const use = (key: string, entry: Promise<Entry<T>>): void => {
    entries.delete(key);
    entries.set(key, entry);
    evict();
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
      if (entries.get(key) === cached) drop(key);
    }
    let entry = entries.get(key);
    if (!entry) {
      const started: Promise<Entry<T>> = options
        .load(deployment, previous)
        .then(({ value, ttlMs }) => {
          if (counted && options.counts?.(value) && entries.get(key) === started) {
            counted.add(key);
            evict();
          }
          return { value, expires: now() + ttlMs };
        });
      entry = started;
      started.catch(() => {
        if (entries.get(key) === started) drop(key);
      });
    }
    use(key, entry);
    return (await entry).value;
  };
}
