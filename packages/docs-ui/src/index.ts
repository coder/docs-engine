/**
 * @coder/docs-ui
 *
 * Shared, framework-agnostic React components for the Coder docs engine: the
 * MDX component map, the OS-aware tab switcher, and the brand mark. The
 * components never import `next/*`; the host injects its own Link via
 * `getMDXComponents`.
 */

export { getMDXComponents } from "./mdx.js";
export {
  DocsContextProvider,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  Gate,
  useDocsRenderContext,
  Var,
  type DocsContextSource,
} from "./docs-context.js";
export { OSTab, detectOS } from "./os-tab.js";
export { CoderMark } from "./coder-mark.js";
export { ErrorPage } from "./error-page.js";
export { Copyright } from "./copyright.js";
export { VersionSwitcher, type VersionSwitcherOption } from "./version-switcher.js";
