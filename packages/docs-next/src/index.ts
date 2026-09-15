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
export { createDocsPage } from "./page.js";
export { DocsProvider } from "./provider.js";
export type { DocsProviderOptions } from "./provider.js";
export { createDocsSearchRoute } from "./search.js";
export { DocsShell } from "./shell.js";
export type { DocsShellProviderOptions } from "./shell.js";
export { coderFaviconIcons, coderFaviconIconsFor } from "./favicons.js";
export type { DocsSource } from "./types.js";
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
