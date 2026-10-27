import assert from "node:assert/strict";
import test from "node:test";
import type { z } from "zod";
import {
  type DocsRenderContext,
  docsRenderContextSchema,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  LICENSE_TIERS,
  parseDocsRenderContext,
  parseStaticDocsRenderContext,
  STATIC_DOCS_RENDER_CONTEXT,
  type StaticDocsRenderContext,
  staticDocsRenderContextSchema,
} from "./render-context.js";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const contextTypeMatches: Same<z.infer<typeof docsRenderContextSchema>, DocsRenderContext> = true;
const staticTypeMatches: Same<
  z.infer<typeof staticDocsRenderContextSchema>,
  StaticDocsRenderContext
> = true;

test("the hand-written context types are the schemas' types", () => {
  assert.equal(contextTypeMatches && staticTypeMatches, true);
});

test("parseDocsRenderContext accepts a full context and drops unknown keys", () => {
  const ctx = parseDocsRenderContext({
    license: "premium",
    features: { "workspace-proxies": true, experimental: false },
    vars: { access_url: "https://coder.example.com" },
    extra: "dropped",
  });
  assert.deepEqual(ctx, {
    license: "premium",
    features: { "workspace-proxies": true, experimental: false },
    vars: { access_url: "https://coder.example.com" },
  });
});

test("parseDocsRenderContext rejects malformed input with a labeled error", () => {
  for (const bad of [
    null,
    "premium",
    { license: "enterprise", features: {}, vars: {} },
    { license: "oss", features: { x: "yes" }, vars: {} },
    { license: "oss", features: {}, vars: { url: 42 } },
    { license: "oss", features: {} },
  ]) {
    assert.throws(
      () => parseDocsRenderContext(bad),
      /@coder\/docs-config: invalid docs render context/,
    );
  }
});

test("the fail-closed default grants nothing", () => {
  assert.deepEqual(FAIL_CLOSED_DOCS_RENDER_CONTEXT, { license: "oss", features: {}, vars: {} });
  assert.ok(Object.isFrozen(FAIL_CLOSED_DOCS_RENDER_CONTEXT));
});

test("a parsed context is frozen, so no consumer can widen it after validation", () => {
  const ctx = parseDocsRenderContext({
    license: "oss",
    features: { "workspace-proxies": false },
    vars: {},
  });
  assert.ok(Object.isFrozen(ctx), "context object");
  assert.ok(Object.isFrozen(ctx.features), "features record");
  assert.ok(Object.isFrozen(ctx.vars), "vars record");
});

test("the license tiers are the vocabulary of a context's license field", () => {
  // Not the vocabulary of `data-cond`, which accepts only `premium`; see the
  // constant's doc comment.
  assert.deepEqual([...LICENSE_TIERS], ["oss", "premium"]);
  assert.equal(
    parseDocsRenderContext({ license: "premium", features: {}, vars: {} }).license,
    "premium",
  );
  assert.throws(
    () => parseDocsRenderContext({ license: "enterprise", features: {}, vars: {} }),
    /license/,
  );
});

test("the static context shows every experiment and is frozen", () => {
  assert.equal(STATIC_DOCS_RENDER_CONTEXT.features, "all");
  assert.equal(STATIC_DOCS_RENDER_CONTEXT.license, "oss");
  assert.ok(Object.isFrozen(STATIC_DOCS_RENDER_CONTEXT));
});

test("features: all is valid only for a static context", () => {
  assert.equal(
    parseStaticDocsRenderContext({ license: "premium", features: "all", vars: {} }).features,
    "all",
  );
  assert.throws(
    () => parseDocsRenderContext({ license: "oss", features: "all", vars: {} }),
    /features/,
  );
});

test("a static context rejects a features record, so a compile cannot strip content", () => {
  // The compile step deletes an experimental block whose flag is off, so a
  // record here would produce a static export with experimental content
  // stripped out of the HTML. "all" is the only value the schema admits, and
  // the type says so too, so a host cannot reach that path by convention alone.
  assert.throws(
    () => parseStaticDocsRenderContext({ license: "oss", features: {}, vars: {} }),
    /features/,
  );
  assert.throws(
    () => parseStaticDocsRenderContext({ license: "oss", features: { alpha: true }, vars: {} }),
    /features/,
  );
});
