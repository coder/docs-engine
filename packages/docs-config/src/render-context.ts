import { z } from "zod";

/**
 * Zod schema for the per-deployment render context the engine gates content on
 * (decision: DOCS-770). The shape is deliberately small:
 *
 *   - `license`: the deployment's tier; gate blocks name the tier they require.
 *   - `features`: enabled feature flags by name; anything absent is off.
 *   - `vars`: deployment values injected inline (for example `access_url`).
 */
export const docsRenderContextSchema = z.object({
  license: z.enum(["oss", "premium"]),
  features: z.record(z.string(), z.boolean()),
  vars: z.record(z.string(), z.string()),
});

/** The per-deployment context conditional docs content renders against. */
export type DocsRenderContext = z.infer<typeof docsRenderContextSchema>;

/**
 * The fail-closed context: open-source, no flags, no vars. The public site and
 * the offline export render with this, and the in-product provider falls back
 * to it while (or if) the live context has not resolved — gated content is
 * not RENDERED without an entitlement, but it is still DELIVERED: gated
 * subtrees ship in every page's static payload today, and hiding happens
 * client-side. Do not gate genuinely sensitive content until server-side
 * stripping lands (DOCS-829).
 */
export const FAIL_CLOSED_DOCS_RENDER_CONTEXT: DocsRenderContext = Object.freeze({
  license: "oss",
  features: Object.freeze({}),
  vars: Object.freeze({}),
});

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
