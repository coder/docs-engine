import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { OPENAPI_PLAYGROUND_MODULE } from "./openapi/playground-stubs.js";

export { OPENAPI_PLAYGROUND_MARKERS } from "./openapi/playground-stubs.js";

const LOADER = fileURLToPath(new URL("./openapi/playground-stub-loader.js", import.meta.url));

interface WebpackConfig {
  module: { rules: unknown[] };
}

/**
 * `config` with fumadocs-openapi's API playground, OAuth flows, fetcher and
 * proxy replaced by inert stubs in every Turbopack and webpack bundle, so none
 * of their code is in the build. An app opts in by wrapping its config.
 */
export function withoutOpenApiPlayground(config: NextConfig): NextConfig {
  const rule = { condition: { path: OPENAPI_PLAYGROUND_MODULE }, loaders: [LOADER] };
  const rules = { ...config.turbopack?.rules };
  const own = rules["*.js"];
  rules["*.js"] = own === undefined ? rule : [...(Array.isArray(own) ? own : [own]), rule];
  const ownWebpack = config.webpack;
  return {
    ...config,
    turbopack: { ...config.turbopack, rules },
    webpack(webpackConfig: WebpackConfig, context) {
      const out: WebpackConfig = ownWebpack ? ownWebpack(webpackConfig, context) : webpackConfig;
      out.module.rules.push({ test: OPENAPI_PLAYGROUND_MODULE, use: [{ loader: LOADER }] });
      return out;
    },
  };
}
