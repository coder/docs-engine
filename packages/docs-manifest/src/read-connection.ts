import { GlobalConfigError, itemsToRecord } from "./write.js";

const READ_HOSTS = new Set(["edge-config.vercel.com", "global-config.vercel.com"]);
const CONFIG_ID_PATTERN = /^ecfg_[A-Za-z0-9]+$/;

export interface ReadConnection {
  baseUrl: string;
  token: string;
}

/** Parses a Global Config connection string; errors never echo it, since it holds the token. */
export function parseReadConnection(text: string): ReadConnection {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG is not a URL");
  }
  if (url.protocol !== "https:" || !READ_HOSTS.has(url.host)) {
    throw new Error(
      "DOCS_VERSIONS_GLOBAL_CONFIG must be an https URL on edge-config.vercel.com or global-config.vercel.com",
    );
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const id = segments[0];
  if (segments.length !== 1 || id === undefined || !CONFIG_ID_PATTERN.test(id)) {
    throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG must name one store, /ecfg_<id>");
  }
  const token = url.searchParams.get("token");
  if (!token) throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG has no token");
  return { baseUrl: `https://${url.host}/${id}`, token };
}

/** Reads every manifest item with the connection string's read token. */
export async function readManifestItemsWithConnection(
  connection: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const { baseUrl, token } = parseReadConnection(connection);
  const response = await fetchImpl(`${baseUrl}/items?version=1`, {
    headers: {
      authorization: `Bearer ${token}`,
      // The SDK's consistentRead: serve the latest write, not an edge copy.
      "x-edge-config-min-updated-at": `${Number.MAX_SAFE_INTEGER}`,
    },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new GlobalConfigError(
      response.status,
      `Global Config read failed (${response.status}): ${text.slice(0, 500)}`,
    );
  }
  return itemsToRecord(text === "" ? undefined : JSON.parse(text));
}
