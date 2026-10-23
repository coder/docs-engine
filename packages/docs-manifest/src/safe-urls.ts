// Imports nothing, so client code (the beta banner) can use this subpath without zod.

/** Whether `value` is a URL whose authority is spelled exactly `https://<host>/`: no userinfo, port or case change. */
export function isPlainHost(value: string, host: string): boolean {
  return URL.canParse(value) && value.startsWith(`https://${host}/`);
}

export const BANNER_HOST = "coder.com";

/**
 * A banner base a page path can be appended to (`${legacyBase}/v2.36/install`):
 * `https://coder.com/<path>` with no surrounding whitespace, trailing slash,
 * empty segment, query or fragment. Read from the raw string, because `new URL`
 * trims whitespace and hides a bare `?` or `#`. The manifest schema and the
 * banner component both judge the served string with this one check.
 */
export function isSafeBannerBase(value: string): boolean {
  if (value !== value.trim() || value.endsWith("/")) return false;
  if (value.includes("?") || value.includes("#")) return false;
  if (value.includes("//", value.indexOf("://") + 3)) return false;
  return isPlainHost(value, BANNER_HOST);
}
