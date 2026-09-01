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
  parseFrontmatter,
  FrontmatterError,
  extractTitle,
  rewriteTarget,
  rewriteContent,
} from "./transform";
export type { RewriteContext } from "./transform";

export {
  buildDirRoutes,
  mapMdPath,
  buildFileMap,
  manifestRoute,
  buildManifestModel,
  findUnbackedManifestRoutes,
  buildDirModel,
  buildMeta,
} from "./routes";

export { isHtml } from "./mdx-plugins/mdast";
export type { MdastNode } from "./mdx-plugins/mdast";

export { divDelta, splitAtClosingDiv } from "./mdx-plugins/html-delimiters";

export { findConditionalMarkerDefects } from "./conditional-markers";
export type { ConditionalMarkerDefect } from "./conditional-markers";

export { rehypeStepTocNumbers } from "./mdx-plugins/rehype-step-toc-numbers";
export type { HastNode } from "./mdx-plugins/rehype-step-toc-numbers";

export {
  rehypeSanitizeCoderDocs,
  coderSanitizeSchema,
} from "./mdx-plugins/rehype-sanitize-coder-docs";

export {
  remarkCoderTabs,
  canonicalOS,
  groupIdFor,
  splitOSLabel,
} from "./mdx-plugins/remark-coder-tabs";

export {
  remarkDetailsAccordion,
  stripTags,
} from "./mdx-plugins/remark-details-accordion";

export { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content";
export { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts";
