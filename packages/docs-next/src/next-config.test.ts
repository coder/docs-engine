import assert from "node:assert/strict";
import test from "node:test";
import type { NextConfig } from "next";
import { withoutOpenApiPlayground } from "./next-config.js";
import { OPENAPI_PLAYGROUND_MODULE } from "./openapi/playground-stubs.js";

const LOADER = /[\\/]openapi[\\/]playground-stub-loader\.js$/;

test("adds a Turbopack rule that runs the stub loader on the playground modules", () => {
  const rules = withoutOpenApiPlayground({}).turbopack?.rules ?? {};
  assert.deepEqual(Object.keys(rules), ["*.js"]);
  const rule = rules["*.js"];
  assert.ok(rule && !Array.isArray(rule));
  assert.deepEqual(rule.condition, { path: OPENAPI_PLAYGROUND_MODULE });
  assert.equal(rule.loaders?.length, 1);
  assert.match(String(rule.loaders?.[0]), LOADER);
});

test("keeps the config's own Turbopack rules and options", () => {
  const mdx = { loaders: ["mdx-loader"], as: "*.js" };
  const own = { condition: { path: /own/ }, loaders: ["own-loader"] };
  const config: NextConfig = {
    trailingSlash: true,
    turbopack: { resolveAlias: { a: "b" }, rules: { "*.mdx": mdx, "*.js": own } },
  };
  const out = withoutOpenApiPlayground(config);
  assert.equal(out.trailingSlash, true);
  assert.deepEqual(out.turbopack?.resolveAlias, { a: "b" });
  assert.equal(out.turbopack?.rules?.["*.mdx"], mdx);
  const js = out.turbopack?.rules?.["*.js"];
  assert.ok(Array.isArray(js));
  assert.equal(js[0], own);
  assert.equal(js.length, 2);
});

test("adds the same loader to webpack after the config's own webpack function", () => {
  const calls: string[] = [];
  const out = withoutOpenApiPlayground({
    webpack: (config: { module: { rules: unknown[] } }) => {
      calls.push("own");
      config.module.rules.push("own-rule");
      return config;
    },
  });
  const webpackConfig = { module: { rules: [] as unknown[] } };
  const result = out.webpack?.(webpackConfig, Object.create(null));
  assert.deepEqual(calls, ["own"]);
  assert.equal(result, webpackConfig);
  assert.equal(webpackConfig.module.rules[0], "own-rule");
  const added = webpackConfig.module.rules[1];
  assert.ok(added && typeof added === "object" && "test" in added && "use" in added);
  assert.equal(added.test, OPENAPI_PLAYGROUND_MODULE);
  assert.match(JSON.stringify(added.use), /playground-stub-loader\.js/);
});
