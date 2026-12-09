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
} from "./content.js";

export { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from "./content.js";

export {
  manifestModes,
  manifestNodeSchema,
  manifestSchema,
  MAX_MANIFEST_DEPTH,
  parseManifest,
} from "./manifest.js";
export type { ManifestIssue, ManifestMode, ParseManifestOptions } from "./manifest.js";

export {
  docsRenderContextSchema,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  LICENSE_TIERS,
  parseDocsRenderContext,
  parseStaticDocsRenderContext,
  STATIC_DOCS_RENDER_CONTEXT,
  staticDocsRenderContextSchema,
} from "./render-context.js";
export type { DocsRenderContext, LicenseTier, StaticDocsRenderContext } from "./render-context.js";
export {
  docChannels,
  docVersionPipelineSchema,
  docVersionSchema,
  parseVersions,
  resolveVersionPipeline,
  versionsSchema,
} from "./versions.js";
export type {
  DocChannel,
  DocVersion,
  DocVersionPipeline,
  ResolvedVersionPipeline,
  VersionsProvider,
} from "./versions.js";

export {
  experimentDisplayName,
  experimentSchema,
  experimentsSchema,
  parseExperiments,
} from "./experiments.js";
export type { Experiment } from "./experiments.js";

export { DOC_STATE_IDS, DOC_STATE_ROUTES, DOC_STATES, isDocState } from "./doc-states.js";
export type { DocState, DocStateId, DocStateLink, DocStateTone } from "./doc-states.js";

export {
  buildReleaseSchedule,
  ESR_SUPPORT_DAYS,
  ESR_VERSIONS_PATH,
  fetchReleaseSchedule,
  formatReleaseDate,
  parseEsrVersions,
  parseReleaseSchedule,
  readReleaseSchedule,
  RELEASE_SCHEDULE_COLUMNS,
  RELEASE_SCHEDULE_REPOSITORY,
  RELEASE_STATUSES,
  releaseScheduleAsOf,
  releaseScheduleDisplayRows,
  releaseScheduleRowSchema,
  releaseScheduleSchema,
  UNSUPPORTED_ROWS,
} from "./release-schedule.js";
export type {
  BuildReleaseScheduleInput,
  FetchReleaseScheduleOptions,
  GitHubRelease,
  ReleaseSchedule,
  ReleaseScheduleDisplayRow,
  ReleaseScheduleRow,
  ReleaseStatus,
} from "./release-schedule.js";

export { isCodeTitle, stripCodeTitle } from "./code-title.js";
export {
  ANALYTICS_SCRIPT_ORIGINS,
  ANALYTICS_SCRIPT_SCHEMES,
  analyticsEnabled,
  consentBootstrapScript,
  DOCS_CONTENT_SECURITY_POLICY,
  docsContentSecurityPolicy,
  GTM_CONTAINER_ID,
  GTM_SCRIPT_URL,
  OSANO_SCRIPT_URL,
} from "./analytics.js";

export { feedbackEnabled } from "./feedback.js";
export { USER_CONTENT_PREFIX } from "./user-content.js";
export {
  HOME_EXTERNAL_HOSTS,
  HOME_ICON_NAMES,
  HOME_LOGO_NAMES,
  HOME_ROUTE_PATTERN,
  MAX_HOME_FILE_BYTES,
  homeFileSchema,
  parseHomeFile,
} from "./home.js";
export type { HomeFile, HomeFileParseResult, HomeIconName, HomeLogoName } from "./home.js";
export * from "./openapi.js";
export { openApiDataDir, openApiDataFile } from "./openapi-data.js";
export { isObject, type JsonObject } from "./json.js";
export { CODE_SERVER_PRODUCT, CODER_PRODUCT, productForUrl, ROUTED_PRODUCTS } from "./products.js";
export type { DocsProduct, RoutedDocsProduct } from "./products.js";

export { MDX_COMPONENT_NAMES } from "./mdx-components.js";
export type { MdxComponentName } from "./mdx-components.js";
