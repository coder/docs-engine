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

export { baseOptions, createBaseOptions } from "./base-options";
export { createDocsPage } from "./page";
export { DocsProvider } from "./provider";
export { createDocsSearchRoute } from "./search";
export { DocsShell } from "./shell";
export { coderFaviconIcons } from "./favicons";
export type { DocsSource } from "./types";
export { createVersionedDocs } from "./versioned";
export type { DocsRenderMode, VersionedDocsOptions } from "./versioned";
export { VersionSwitcherNav } from "./versioned-switcher";
export {
  resolveSlug,
  switchHref,
  versionBaseUrl,
  versionHref,
  versionPrefix,
  versionStaticParams,
  versionSwitcherOptions,
} from "./version-routing";
export type { ResolvedSlug } from "./version-routing";
