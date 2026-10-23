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

// Vercel serves each of these as the file `a.svg` (checked on a preview) but
// matches header sources against the raw path, so each must get the sandbox.
export const SVG_PATH_SPELLINGS = [
  "/a.svg",
  "/x/y/B.SVG",
  "/z.Svg",
  "/a%2Esvg",
  "/a%2esvg",
  "/a%2E%73%76%67",
  "/a.%53%56%47",
  "/a.sv%67",
  "/a.svg/",
  "/a.svg%2F",
  "/a.svg%2f%2F",
  "/a.svg/.",
  "/a.svg/%2e",
  "/a.svg%5C",
  "/a%2esvg%2f",
];
