const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function repaired(raw: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || typeof value.url !== "string" || !isRecord(value.variables))
    return undefined;
  const variables: Record<string, string> = {};
  let url = value.url;
  for (const [key, variable] of Object.entries(value.variables)) {
    if (typeof variable !== "string") return undefined;
    variables[key] = variable.trim();
    url = url.replaceAll(`{${key}}`, variables[key]);
  }
  const parsed = URL.canParse(url) ? new URL(url) : undefined;
  if (parsed?.protocol !== "http:" && parsed?.protocol !== "https:") return undefined;
  return JSON.stringify({ ...value, variables });
}

/**
 * Trims the server URL fumadocs-openapi keeps in `localStorage`, and removes
 * it when it is still not an absolute HTTP(S) URL, so the page falls back to
 * the document's default server instead of throwing from `new URL()`.
 */
export function repairStoredServer(storageKey: string): void {
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    return;
  }
  if (raw === null) return;
  const next = repaired(raw);
  try {
    if (next === undefined) localStorage.removeItem(storageKey);
    else if (next !== raw) localStorage.setItem(storageKey, next);
  } catch {}
}
