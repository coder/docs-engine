import { init, parse } from "es-module-lexer";

/** fumadocs-openapi's modules that send requests or run auth flows: the API playground, its OAuth flows and fetcher, and the server's proxy and OAuth redirect handler. */
export const OPENAPI_PLAYGROUND_MODULE =
  /[\\/]fumadocs-openapi[\\/]dist[\\/]((?:ui[\\/])?playground[\\/][^\\/]+\.js|server[\\/](?:proxy|oauth)\.js)$/;

/** Strings found only in those modules: JavaScript that holds one ships playground code. */
export const OPENAPI_PLAYGROUND_MARKERS = [
  "fumadocs-openapi-flow",
  "fumadocs-openapi-oauth",
  "grant_type",
  "device_code",
  "proxyForwardCookie",
  "is required for proxy url",
];

const unavailable = `function unavailable() {
  throw new Error("fumadocs-openapi's API playground is not included in this build");
}`;

const STUBS: Record<string, string> = {
  "playground/auth.js": `"use client";
${unavailable}
export function PlaygroundAuthProvider({ children }) {
  return children;
}
export {
  unavailable as finishOAuthFlow,
  unavailable as requestOAuthToken,
  unavailable as useAuthFields,
  unavailable as useAuthRedirect,
  unavailable as useOpenIdConnectFlows,
  unavailable as usePlaygroundAuth,
};
`,
  "playground/fetcher.js": `${unavailable}
export { unavailable as createBrowserFetcher, unavailable as proxied };
`,
  "playground/use-playground.js": `"use client";
${unavailable}
export { unavailable as usePlayground };
`,
  "ui/playground/client.js": `"use client";
${unavailable}
export default function PlaygroundClient() {
  return null;
}
export function DefaultResultDisplay() {
  return null;
}
export const Custom = { useController: unavailable };
`,
  "server/proxy.js": `${unavailable}
export { unavailable as createProxy };
`,
  "server/oauth.js": `${unavailable}
export { unavailable as createOAuthHandler };
`,
};

/** The modules that have a stub, relative to fumadocs-openapi's `dist/`. */
export const OPENAPI_PLAYGROUND_STUBBED = Object.keys(STUBS);

const exportNames = (source: string, file: string): string[] =>
  parse(source, file)[1]
    .map((entry) => entry.n)
    .toSorted();

/**
 * The inert stand-in for the fumadocs-openapi module at `file`, whose own code
 * is `source`. Rejects when the module has no stub or the stub's exports
 * differ from the module's, so an upgrade that changes either fails the build.
 */
export async function playgroundStub(file: string, source: string): Promise<string> {
  await init;
  const rel = OPENAPI_PLAYGROUND_MODULE.exec(file)?.[1]?.replaceAll("\\", "/");
  const stub = rel === undefined ? undefined : STUBS[rel];
  if (rel === undefined || stub === undefined) {
    throw new Error(`no inert stub for ${file}; stub it in @coder/docs-next before using it`);
  }
  const want = exportNames(source, file);
  const have = exportNames(stub, `${rel} stub`);
  if (want.join() !== have.join()) {
    throw new Error(
      `fumadocs-openapi's ${rel} exports ${want.join(", ")}, but its stub exports ${have.join(", ")}`,
    );
  }
  return stub;
}
