import { z } from "zod";
import {
  type DocsRenderContext,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  LICENSE_TIERS,
  type LicenseTier,
  STATIC_DOCS_RENDER_CONTEXT,
  type StaticDocsRenderContext,
} from "./render-context-shape.js";

export {
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  LICENSE_TIERS,
  STATIC_DOCS_RENDER_CONTEXT,
  type DocsRenderContext,
  type LicenseTier,
  type StaticDocsRenderContext,
};

/**
 * Zod schema for the per-deployment render context the engine gates content on.
 * The shape is deliberately small:
 *
 *   - `license`: the deployment's tier; gate blocks name the tier they require.
 *   - `features`: enabled feature flags by name; anything absent is off.
 *   - `vars`: deployment values injected inline (for example `access_url`).
 *
 * The schema is `readonly` throughout, so a parsed context is frozen and the
 * inferred type rejects mutation at compile time. Gating decisions are read
 * from this object all over the tree; nothing may edit one in place.
 */
export const docsRenderContextSchema = z
  .object({
    license: z.enum(LICENSE_TIERS),
    features: z.record(z.string(), z.boolean()).readonly(),
    vars: z.record(z.string(), z.string()).readonly(),
  })
  .readonly();

/**
 * The context a static surface compiles against. It differs from a fetched
 * context in one way: `features` is the literal `"all"`, meaning every
 * experimental block renders (labelled Experimental) because there is no
 * deployment to ask. `parseDocsRenderContext` rejects `"all"`: a fetched
 * context must name the flags the deployment actually enables.
 *
 * `"all"` is the ONLY value the literal admits, and that is load-bearing: the
 * compile step deletes an experimental block whose flag is off, so a
 * record-typed `features` here would produce a static export with experimental
 * content stripped out of the HTML — exactly the build-time stripping the
 * annotation contract forbids. A per-deployment `features` record belongs to
 * `DocsRenderContext`, which only the runtime provider consumes.
 */
export const staticDocsRenderContextSchema = z
  .object({
    license: z.enum(LICENSE_TIERS),
    features: z.literal("all"),
    vars: z.record(z.string(), z.string()).readonly(),
  })
  .readonly();

export function parseStaticDocsRenderContext(input: unknown): StaticDocsRenderContext {
  const result = staticDocsRenderContextSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "context";
    throw new Error(
      `@coder/docs-config: invalid static docs render context: ${at}: ${issue?.message ?? "unknown error"}`,
    );
  }
  return result.data;
}

/**
 * Parse and validate a docs render context, typically an API response from the
 * deployment. Unknown keys are dropped; malformed input throws so a caller can
 * fall back to `FAIL_CLOSED_DOCS_RENDER_CONTEXT` rather than trusting it.
 */
export function parseDocsRenderContext(input: unknown): DocsRenderContext {
  const result = docsRenderContextSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "context";
    const detail = issue?.message ?? "unknown error";
    throw new Error(`@coder/docs-config: invalid docs render context: ${at}: ${detail}`);
  }
  return result.data;
}
