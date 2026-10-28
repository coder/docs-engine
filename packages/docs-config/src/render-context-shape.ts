/**
 * Every license tier a deployment can report, for the `license` field of a
 * render context. It is NOT the set of values `data-cond` accepts: a marker
 * names a condition, not a tier, and `premium` is the only condition
 * (`@coder/docs-transforms`'s `remark-conditional-content` and its validator
 * both compare against that literal). Adding a tier here therefore widens what
 * a deployment may report, and nothing else — it does not make
 * `data-cond="<new tier>"` start validating.
 */
export const LICENSE_TIERS = ["oss", "premium"] as const;

/** A deployment's license tier. */
export type LicenseTier = (typeof LICENSE_TIERS)[number];

/**
 * The per-deployment context conditional docs content renders against; see
 * `docsRenderContextSchema`, which validates it.
 */
export type DocsRenderContext = Readonly<{
  license: LicenseTier;
  features: Readonly<Record<string, boolean>>;
  vars: Readonly<Record<string, string>>;
}>;

/** The context a static surface compiles against; see `staticDocsRenderContextSchema`. */
export type StaticDocsRenderContext = Readonly<{
  license: LicenseTier;
  features: "all";
  vars: Readonly<Record<string, string>>;
}>;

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
