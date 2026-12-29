/**
 * @coder/docs-ui
 *
 * Shared, framework-agnostic React components for the Coder docs engine: the
 * MDX component map, the OS-aware tab switcher, the brand mark, and the icon
 * vocabulary (`./icons.tsx`) that names the glyphs a link or a control uses to
 * make a recurring statement. The components never import `next/*`; the host
 * injects its own Link via `getMDXComponents`.
 */

export { DropdownCaret, ExternalLinkMark } from "./icons.js";
export { Callout } from "./callout.js";
export { refusalToFalse, useCopyFeedback } from "./clipboard.js";
export { CodeBlock, copyCodeBlock, withSafeCopy } from "./code-block.js";
export { getMDXComponents, prefixAssetPath } from "./mdx.js";
export {
  DocsContextProvider,
  Experimental,
  FAIL_CLOSED_DOCS_RENDER_CONTEXT,
  Premium,
  useDocsRenderContext,
  Var,
  type DocsContextSource,
} from "./docs-context.js";
export {
  ExperimentalNote,
  FEATURE_STAGES_HREF,
  PremiumCallout,
  PremiumNote,
} from "./annotations.js";
export { OSTab, detectOS } from "./os-tab.js";
export { escapeTabValue } from "./tabs.js";
export {
  MOTION_PREFERENCE,
  onMotionPreferenceChange,
  prefersReducedMotion,
} from "./motion-preference.js";
export { followSectionLink, type SectionLinkClick } from "./section-scroll.js";
export { ExternalLink } from "./external-link.js";
export { ReleasesTable, type ReleasesTableProps } from "./releases-table.js";
export { CoderMark } from "./coder-mark.js";
export { CODER_SOCIAL_LINKS, type SocialLink } from "./social-links.js";
export { ErrorPage } from "./error-page.js";
export { NOT_FOUND_ARTWORK_PATH, NotFoundPage } from "./not-found-page.js";
export { SearchButton } from "./search-button.js";
export { Copyright } from "./copyright.js";
export { VersionSwitcher, type VersionSwitcherOption } from "./version-switcher.js";
export {
  RuntimeVersionSwitcher,
  runtimeVersionHref,
  versionSwitcherOptionsFromDocument,
  type VersionsDocumentDevelopment,
  type VersionsDocumentLine,
} from "./runtime-version-switcher.js";
export {
  fetchVersionsDocument,
  useVersionsDocument,
  type VersionsDocumentBanner,
  type VersionsDocumentShape,
  type VersionsDocumentState,
} from "./versions-document-client.js";
export {
  BetaBanner,
  betaBannerHref,
  betaBannerLinkLabel,
  betaBannerLinkText,
  betaBannerStorageKey,
  isSafeLegacyBase,
  shouldShowBetaBanner,
  type BetaBannerVersion,
} from "./beta-banner.js";
export { StateBadgeLinks, stateBadgeHref } from "./state-badge-links.js";
export { TitleText } from "./title-text.js";
export { CookiePreferencesButton, OsanoScript } from "./cookie-preferences.js";
