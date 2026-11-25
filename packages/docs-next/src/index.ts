/**
 * @coder/docs-next
 *
 * The Fumadocs App Router (Next.js) adapter: building blocks that assemble a
 * docs site from a Coder docs source: the search/theme provider, the base layout
 * options (Coder brand nav), the catch-all page route, the static search route,
 * and the docs shell. The consumer app owns `source.config.ts`, the
 * `fumadocs-mdx` source, `next.config`, and `global.css`; these exports supply
 * the wiring in between.
 */

export { baseOptions, createBaseOptions } from "./base-options.js";
export {
  createLlmsRoutes,
  createVersionedLlmsRoutes,
  llmsSectionFor,
  sourceHasProduct,
} from "./llms-routes.js";
export type {
  LlmsRouteModule,
  LlmsRoutesOptions,
  LlmsSection,
  LlmsStaticRouteModule,
  MarkdownTwinParams,
  VersionedLlmsIndexParams,
  VersionedMarkdownTwinParams,
} from "./llms-routes.js";
export {
  LLMS_CONTENT_TYPE,
  MARKDOWN_CONTENT_TYPE,
  MARKDOWN_DIR,
  llmsFileUrl,
  markdownTwinSlug,
  markdownTwinUrl,
  pageSlugFromTwin,
  renderLlmsFull,
  renderLlmsIndex,
  renderPageMarkdown,
} from "./llms.js";
export type { LlmsFullEntry, LlmsIndexEntry, LlmsSectionLink, MarkdownTwinPage } from "./llms.js";
export {
  OPEN_GRAPH_HEADER,
  OPEN_GRAPH_IMAGE_HEIGHT,
  OPEN_GRAPH_IMAGE_WIDTH,
  OPEN_GRAPH_SITE_NAME,
  OPEN_GRAPH_TEXT_LIMIT,
  OPEN_GRAPH_TWITTER_SITE,
  openGraphImageUrl,
  openGraphMetadata,
  sectionBadge,
} from "./open-graph.js";
export type {
  BadgeSource,
  OpenGraphImageInput,
  OpenGraphOptions,
  OpenGraphPage,
} from "./open-graph.js";
export { DocsArticle } from "./article.js";
export {
  DISPLAY_PREFERENCES,
  DISPLAY_PREFERENCES_SCRIPT,
  DisplayPreferencesScript,
  readDisplayPreference,
  writeDisplayPreference,
} from "./display-preferences.js";
export type {
  ContrastPreference,
  DisplayPreference,
  DisplayPreferenceChoice,
  MotionPreference,
} from "./display-preferences.js";
export { DisplaySettings } from "./display-settings.js";
export { editOnGithubFrom, type EditOnGithub } from "./edit-on-github.js";
export { INLINE_TOC_OPEN_LIMIT, InlineToc } from "./inline-toc.js";
export { createDocsPage } from "./page.js";
export { NotFoundDocsPage } from "./not-found-page.js";
export type { DocsPageOptions } from "./page.js";
export { PageActions } from "./page-actions.js";
export type { PageActionsOption } from "./page-actions.js";
export { DocsProvider } from "./provider.js";
export type { DocsProviderOptions } from "./provider.js";
export { createDocsSearchRoute } from "./search.js";
export { canonicalUrl, seoMetadata, withSeoMetadata } from "./seo.js";
export type { SeoMetadata } from "./seo.js";
export {
  SITEMAP_CONTENT_TYPE,
  type SitemapEntry,
  createSitemapRoute,
  lastModifiedFrom,
  renderSitemap,
} from "./sitemap.js";
export { DocsShell } from "./shell.js";
export { navTitlePlugin } from "./nav-title-plugin.js";
export { openapiDeprecatedPlugin } from "./openapi-deprecated-plugin.js";
export { productRoots, productRootsPlugin, rootProductOf } from "./product-roots.js";
export type { DocsShellProviderOptions } from "./shell.js";
export { DEFAULT_TOC_DEPTH, pageToc } from "./toc.js";
export type { PageTocOptions } from "./toc.js";
export { coderFaviconIcons, coderFaviconIconsFor } from "./favicons.js";
export { screenshotBackdropStyle } from "./screenshot-backdrop.js";
export type { ScreenshotBackdropStyle } from "./screenshot-backdrop.js";
export type { DocsSource, RenderBody, RenderBodyContext } from "./types.js";
export { createVersionedDocs } from "./versioned.js";
export type { DocsRenderMode, VersionedDocsOptions } from "./versioned.js";
export {
  normalizeBasePath,
  resolveSlug,
  switchHref,
  versionBaseUrl,
  versionHref,
  versionPrefix,
  versionStaticParams,
  versionSwitcherOptions,
} from "./version-routing.js";
export type { ResolvedSlug } from "./version-routing.js";
export { pageUrlFrom, viewOptionLinks } from "./view-option-links.js";
export type { ViewOptionLink, ViewOptionLinksInput } from "./view-option-links.js";
export { ViewOptions } from "./view-options.js";
