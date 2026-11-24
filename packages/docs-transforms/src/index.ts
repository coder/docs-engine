/**
 * @coder/docs-transforms
 *
 * String transforms and remark/rehype plugins that turn the Coder docs corpus
 * into a Fumadocs content tree. The transforms are pure and side-effect-free;
 * the plugins operate on mdast/hast nodes.
 */

export {
  slugSegment,
  isIndexFile,
  normalizeManifestPath,
  titleCase,
  lastSeg,
  normalizeFences,
  normalizeStepHeadings,
  stripDoctoc,
  stripBadgeLines,
  stripHtmlComments,
  normalizeAngleBrackets,
  escapeCurlyBraces,
  selfCloseVoidElements,
  scanHtmlContent,
  scanMarkdownNesting,
  MAX_MARKDOWN_NESTING_DEPTH,
  findIncludeDirectives,
  parseFrontmatter,
  FrontmatterError,
  extractTitle,
  headingIds,
  rewriteTarget,
  rewriteContent,
} from "./transform.js";
export type {
  HtmlScanResult,
  IncludeDirective,
  MarkdownNesting,
  RewriteContext,
} from "./transform.js";

export {
  buildDirRoutes,
  mapMdPath,
  buildFileMap,
  manifestRoute,
  buildManifestModel,
  findUnbackedManifestRoutes,
  flattenLoneIndexPages,
  buildDirModel,
  buildMeta,
  buildManifestNestedMeta,
} from "./routes.js";

export {
  LEGACY_CALENDAR_END,
  LEGACY_CALENDAR_START,
  RELEASES_TABLE_FALLBACK,
  rewriteLegacyReleaseCalendar,
} from "./legacy-release-calendar.js";

export { trimSlashes, trimTrailingSlashes } from "./slashes.js";

export { MAX_SEO_TITLE_CHARS, isSeoTitle } from "./seo-title.js";

export { safeHeadingId } from "./mdx-plugins/remark-safe-heading-ids.js";

export { isHtml } from "./mdx-plugins/mdast.js";
export type { MdastNode } from "./mdx-plugins/mdast.js";

export { divDelta, splitAtClosingDiv } from "./mdx-plugins/html-delimiters.js";

export { findConditionalMarkerDefects, findFeatureFlags } from "./conditional-markers.js";
export type { ConditionalMarkerDefect } from "./conditional-markers.js";
export { findTabClassTypos } from "./tab-class-typos.js";

export type { HastNode } from "./mdx-plugins/rehype-sanitize-coder-docs.js";

export {
  rehypeSanitizeCoderDocs,
  coderSanitizeSchema,
} from "./mdx-plugins/rehype-sanitize-coder-docs.js";

export {
  remarkCoderTabs,
  canonicalOS,
  groupIdFor,
  splitOSLabel,
} from "./mdx-plugins/remark-coder-tabs.js";

export { remarkDetailsAccordion, stripTags } from "./mdx-plugins/remark-details-accordion.js";

export { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";
export { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts.js";
export { findUnknownProseTags } from "./unknown-prose-tags.js";
