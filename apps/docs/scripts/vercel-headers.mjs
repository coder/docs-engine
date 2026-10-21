import { getTransformedRoutes } from "@vercel/routing-utils";

// Vercel reads each `source` as path-to-regexp, not as a regex, so compile with its own code.
export function compileVercelHeaders(headers) {
  const { routes, error } = getTransformedRoutes({ headers });
  if (error) throw new Error(`vercel.json headers do not compile: ${error.message}`);
  return routes;
}

// Every matching header route applies in order, so a later one wins on the same key.
export function headersForPath(routes, urlPath) {
  const headers = {};
  for (const route of routes) {
    if (route.handle) break;
    if (!route.headers || !new RegExp(route.src).test(urlPath)) continue;
    for (const [key, value] of Object.entries(route.headers)) headers[key.toLowerCase()] = value;
  }
  return headers;
}
