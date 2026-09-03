import { z } from "zod";

/**
 * Every license tier a deployment can report. Gate markers name the tier they
 * require, so the authoring-time validator checks `data-cond` values against
 * this list rather than accepting any token and hiding the block at runtime.
 */
export const LICENSE_TIERS = ["oss", "premium"] as const;

/** A deployment's license tier. */
export type LicenseTier = (typeof LICENSE_TIERS)[number];

/**
 * Zod schema for the per-deployment render context the engine gates content on
 * (decision: DOCS-770). The shape is deliberately small:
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

/** The per-deployment context conditional docs content renders against. */
export type DocsRenderContext = z.infer<typeof docsRenderContextSchema>;

/**
 * The context a static surface compiles against. It differs from a fetched
 * context in one way: `features` may be the literal `"all"`, meaning every
 * experimental block renders (labelled Experimental) because there is no
 * deployment to ask. `parseDocsRenderContext` rejects `"all"`: a fetched
 * context must name the flags the deployment actually enables.
 */
export const staticDocsRenderContextSchema = z
  .object({
    license: z.enum(LICENSE_TIERS),
    features: z.union([z.literal("all"), z.record(z.string(), z.boolean()).readonly()]),
    vars: z.record(z.string(), z.string()).readonly(),
  })
  .readonly();

export type StaticDocsRenderContext = z.infer<typeof staticDocsRenderContextSchema>;

/**
 * What the public site and the offline export compile against: an OSS reader
 * who sees every premium block with its Premium label and every experimental
 * block with its Experimental label.
 */
export const STATIC_DOCS_RENDER_CONTEXT: StaticDocsRenderContext = Object.freeze({
  license: "oss",
  features: "all",
  vars: Object.freeze({}),
});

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
 * The unresolved state of a fetched context: open-source, no flags, no vars.
 * The in-product provider exposes this until the deployment's context resolves
 * and validates, so a premium block renders with its Premium label and an
 * experimental block renders nothing until the deployment says otherwise. The
 * static surfaces do not use it; they compile against
 * `STATIC_DOCS_RENDER_CONTEXT`.
 */
export const FAIL_CLOSED_DOCS_RENDER_CONTEXT: DocsRenderContext = Object.freeze({
  license: "oss",
  features: Object.freeze({}),
  vars: Object.freeze({}),
});

/** Whether a string names a license tier this engine knows how to gate on. */
export function isLicenseTier(value: string): value is LicenseTier {
  return (LICENSE_TIERS as readonly string[]).includes(value);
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
