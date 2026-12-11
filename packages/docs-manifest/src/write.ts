import {
  BANNER_KEY,
  FEEDBACK_KEY,
  MANIFEST_KEY_PATTERN,
  parseBannerItem,
  parseFeedbackItem,
  parseManifestItems,
} from "./items.js";

const API_ROOT = "https://api.vercel.com/v1/global-config";
const CONFIG_ID_PATTERN = /^ecfg_[A-Za-z0-9]+$/;
const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export interface ManifestWrite {
  key: string;
  value: unknown;
}

export interface ItemsPatch {
  items: (
    | { operation: "upsert"; key: string; value: unknown }
    | { operation: "delete"; key: string }
  )[];
}

export interface GlobalConfigTarget {
  configId: string;
  teamId: string;
  /** A Vercel REST API token whose only job is writing this store. */
  token: string;
  fetch?: typeof fetch;
}

export class GlobalConfigError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GlobalConfigError";
    this.status = status;
  }
}

function itemsUrl(target: { configId: string; teamId: string }): string {
  if (!CONFIG_ID_PATTERN.test(target.configId)) {
    throw new Error(`configId must match ${CONFIG_ID_PATTERN}`);
  }
  return `${API_ROOT}/${target.configId}/items?teamId=${encodeURIComponent(target.teamId)}`;
}

/**
 * One publish is one PATCH: every item it touches goes in a single `items`
 * array, applied atomically by the API. Keys are validated here so an illegal
 * key fails before the request rather than failing the whole batch remotely.
 *
 * A `null` value deletes the key. The publisher's rollback uses it to remove
 * an item the failed publish created, so a restore lands on exactly the state
 * the store held before, not on a mix of old values and a new orphan.
 */
export function buildItemsPatch(writes: ManifestWrite[]): ItemsPatch {
  if (writes.length === 0) throw new Error("a patch needs at least one write");
  const seen = new Set<string>();
  return {
    items: writes.map(({ key, value }) => {
      if (!MANIFEST_KEY_PATTERN.test(key)) throw new Error(`illegal key ${JSON.stringify(key)}`);
      if (seen.has(key)) throw new Error(`duplicate key ${JSON.stringify(key)}`);
      seen.add(key);
      if (value === null) return { operation: "delete" as const, key };
      return { operation: "upsert" as const, key, value };
    }),
  };
}

async function request(
  target: { token: string; fetch?: typeof fetch },
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const fetchImpl = target.fetch ?? fetch;
  const response = await fetchImpl(url, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: `Bearer ${target.token}`,
    },
  });
  const text = await response.text();
  if (!response.ok) {
    // The token never appears in the API's error body, and it is not echoed here.
    throw new GlobalConfigError(
      response.status,
      `Global Config request failed (${response.status}): ${text}`,
    );
  }
  return text === "" ? undefined : JSON.parse(text);
}

/**
 * Sends `writes` to the store as one PATCH. Keys are validated by
 * `buildItemsPatch`; values are validated here by parsing `writes` as a
 * complete store fragment through `parseManifestItems`, the same schemas the
 * reader enforces, so a value that would fail every router isolate on the
 * next fetch fails this call instead and never reaches the store. The reader
 * deliberately tolerates a malformed `banner` (a cosmetic item must not 503 a
 * router isolate), so a banner or feedback write is validated strictly here as well: the
 * write path stays loud where the read path is quiet.
 */
export async function writeManifestItems(
  target: GlobalConfigTarget,
  writes: ManifestWrite[],
): Promise<void> {
  const upserts = writes.filter((write) => write.value !== null);
  parseManifestItems(Object.fromEntries(upserts.map((write) => [write.key, write.value])));
  for (const write of upserts) {
    if (write.key === BANNER_KEY) parseBannerItem(write.value);
    if (write.key === FEEDBACK_KEY) parseFeedbackItem(write.value);
  }
  const body = JSON.stringify(buildItemsPatch(writes));
  await request(target, itemsUrl(target), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body,
  });
}

/**
 * The REST items endpoint returns an array of `{ key, value, ... }` records
 * (with `createdAt`, `updatedAt`, and the store id alongside), unlike the SDK
 * and the Global Config edge endpoint, which return a key-to-value map.
 * Both shapes are accepted and normalised to the map every reader expects.
 */
export function itemsToRecord(items: unknown): Record<string, unknown> {
  if (items === undefined || items === null) return {};
  if (Array.isArray(items)) {
    const record: Record<string, unknown> = {};
    for (const entry of items) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as { key?: unknown }).key !== "string"
      ) {
        throw new Error("Global Config items response has an entry without a string key");
      }
      const { key, value } = entry as { key: string; value: unknown };
      record[key] = value;
    }
    return record;
  }
  if (typeof items === "object") return items as Record<string, unknown>;
  throw new Error("Global Config items response is neither an array nor an object");
}

export async function readManifestItems(
  target: GlobalConfigTarget,
): Promise<Record<string, unknown>> {
  const items = await request(target, itemsUrl(target), {
    method: "GET",
  });
  return itemsToRecord(items);
}

export async function createGlobalConfig(
  target: Omit<GlobalConfigTarget, "configId"> & { slug: string },
): Promise<{ id: string; slug: string }> {
  if (!SLUG_PATTERN.test(target.slug))
    throw new Error(`slug must match ${SLUG_PATTERN}: ${JSON.stringify(target.slug)}`);
  const created = (await request(
    target,
    `${API_ROOT}?teamId=${encodeURIComponent(target.teamId)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: target.slug }),
    },
  )) as { id: string; slug: string };
  return { id: created.id, slug: created.slug };
}
