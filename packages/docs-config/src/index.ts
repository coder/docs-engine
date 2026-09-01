/**
 * @coder/docs-config
 *
 * Typed configuration schema and shared contract types for the Coder docs
 * engine. This is the low-level contract the rest of the engine builds on: the
 * versions/provider seam that the multi-version renderer and the content
 * providers in `@coder/docs-sources` both depend on. It has no dependency on the
 * other `@coder/*` packages.
 */

export type {
  DocFile,
  DocImage,
  DocSource,
  Manifest,
  ManifestNode,
  RedirectMap,
} from "./content";

export { IMAGE_EXTENSIONS } from "./content";

export { manifestNodeSchema, manifestSchema, parseManifest } from "./manifest";

export {
  docsRenderContextSchema,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  isLicenseTier,
  LICENSE_TIERS,
  parseDocsRenderContext,
} from "./render-context";
export type { DocsRenderContext, LicenseTier } from "./render-context";
export { docChannels, docVersionSchema, parseVersions, versionsSchema } from "./versions";
export type { DocChannel, DocVersion, VersionsProvider } from "./versions";
