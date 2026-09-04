import { type Manifest, resolveRoute } from "@coder/docs-manifest";

export interface RewritePlan {
  destination: URL;
  /** Request headers to send upstream, allow-listed plus the bypass header. */
  headers: Headers;
}

const FORWARDED = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "if-none-match",
  "if-modified-since",
  "range",
  "user-agent",
]);

/**
 * Only an allow-list of request headers travels to the version deployment.
 * Cookies (the router's own Vercel Authentication session), authorization,
 * and `x-*` headers stay behind; the deployment serves static files and needs
 * none of them. Next propagates its own RSC headers on rewrites by itself.
 */
export function forwardedRequestHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (FORWARDED.has(name.toLowerCase())) headers.set(name, value);
  }
  return headers;
}

export function planRewrite(
  url: URL,
  manifest: Manifest,
  options: { basePath?: string; bypassSecret?: string },
): RewritePlan | null {
  const target = resolveRoute(url.pathname, manifest, { basePath: options.basePath });
  if (!target) return null;
  const destination = new URL(target.path, target.deployment);
  destination.search = url.search;
  const headers = new Headers();
  if (options.bypassSecret) headers.set("x-vercel-protection-bypass", options.bypassSecret);
  return { destination, headers };
}
