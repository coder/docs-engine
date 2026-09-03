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
  stripHtmlComments,
  normalizeAngleBrackets,
  escapeCurlyBraces,
  selfCloseVoidElements,
  scanHtmlContent,
  parseFrontmatter,
  FrontmatterError,
  extractTitle,
  rewriteTarget,
  rewriteContent,
} from "./transform.js";
export type { HtmlScanResult, RewriteContext } from "./transform.js";

export {
  buildDirRoutes,
  mapMdPath,
  buildFileMap,
  manifestRoute,
  buildManifestModel,
  findUnbackedManifestRoutes,
  buildDirModel,
  buildMeta,
} from "./routes.js";

export { isHtml } from "./mdx-plugins/mdast.js";
export type { MdastNode } from "./mdx-plugins/mdast.js";

export { divDelta, splitAtClosingDiv } from "./mdx-plugins/html-delimiters.js";

export { findConditionalMarkerDefects } from "./conditional-markers.js";
export type { ConditionalMarkerDefect } from "./conditional-markers.js";

export { rehypeStepTocNumbers } from "./mdx-plugins/rehype-step-toc-numbers.js";
export type { HastNode } from "./mdx-plugins/rehype-step-toc-numbers.js";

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

export {
  remarkDetailsAccordion,
  stripTags,
} from "./mdx-plugins/remark-details-accordion.js";

export {
  DEFAULT_PREMIUM_CALLOUT,
  remarkConditionalContent,
} from "./mdx-plugins/remark-conditional-content.js";
export { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts.js";
export { createCoderMdxOptions } from "./mdx-config.js";
