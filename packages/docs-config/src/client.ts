/**
 * @coder/docs-config/client
 *
 * The part of the contract browser code needs, without zod: client components
 * import from here, never from the package root, so no page ships the schema
 * library. `client-entry.test.ts` fails if anything here starts importing it.
 */

export {
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  LICENSE_TIERS,
  STATIC_DOCS_RENDER_CONTEXT,
} from "./render-context-shape.js";
export type {
  DocsRenderContext,
  LicenseTier,
  StaticDocsRenderContext,
} from "./render-context-shape.js";

export {
  formatReleaseDate,
  readReleaseSchedule,
  RELEASE_SCHEDULE_COLUMNS,
  RELEASE_SCHEDULE_REPOSITORY,
  RELEASE_STATUSES,
  releaseScheduleAsOf,
  releaseScheduleDisplayRows,
} from "./release-schedule-table.js";
export type {
  ReleaseSchedule,
  ReleaseScheduleDisplayRow,
  ReleaseScheduleRow,
  ReleaseStatus,
} from "./release-schedule-table.js";

export { isCodeTitle, stripCodeTitle } from "./code-title.js";
export { DOC_STATE_IDS, DOC_STATE_ROUTES, DOC_STATES, isDocState } from "./doc-states.js";
export type { DocState, DocStateId, DocStateLink, DocStateTone } from "./doc-states.js";
export { USER_CONTENT_PREFIX } from "./user-content.js";
export { CODE_SERVER_PRODUCT, CODER_PRODUCT, productForUrl, ROUTED_PRODUCTS } from "./products.js";
export type { DocsProduct, RoutedDocsProduct } from "./products.js";
export { MDX_COMPONENT_NAMES } from "./mdx-components.js";
export type { MdxComponentName } from "./mdx-components.js";

export {
  API_REFERENCE_DIR,
  collectRefs,
  DEPLOYMENT_URL_ENV,
  HTTP_METHODS,
  isApiReferenceSlug,
  isHttpMethod,
  SESSION_TOKEN_ENV,
  SESSION_TOKEN_HEADER,
} from "./openapi.js";
export type {
  HttpMethod,
  OpenApiLanding,
  OpenApiLandingOperation,
  OpenApiLandingSection,
  OpenApiOperationRef,
  OpenApiPagesData,
  OpenApiSchemaRow,
  OpenApiSchemas,
} from "./openapi.js";
export { isObject, type JsonObject } from "./json.js";

export { trackDocsEvent } from "./track.js";
export type { DocsEventData } from "./track.js";
export { GTM_CONTAINER_ID } from "./analytics.js";
