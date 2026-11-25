import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DOC_STATE_IDS,
  experimentDisplayName,
  HTTP_METHODS,
  isCodeTitle,
  isDocState,
  isHttpMethod,
  isObject,
} from "@coder/docs-config";
import type { DocImage, DocSource, ManifestIssue } from "@coder/docs-config";
import {
  FrontmatterError,
  MAX_SEO_TITLE_CHARS,
  type RewriteContext,
  buildDirModel,
  buildDirRoutes,
  buildFileMap,
  buildManifestModel,
  buildManifestNestedMeta,
  buildMeta,
  extractTitle,
  findConditionalMarkerDefects,
  findFeatureFlags,
  findUnknownProseTags,
  findTabClassTypos,
  findUnbackedManifestRoutes,
  flattenLoneIndexPages,
  isSeoTitle,
  normalizeFences,
  normalizeStepHeadings,
  rewriteContent,
  rewriteLegacyReleaseCalendar,
  scanHtmlContent,
  scanMarkdownNesting,
  MAX_MARKDOWN_NESTING_DEPTH,
  selfCloseVoidElements,
  stripBadgeLines,
  stripDoctoc,
  stripHtmlComments,
  trimSlashes,
} from "@coder/docs-transforms";
import { imageSize } from "@fumari/image-size";
import { MAX_INCLUDE_DEPTH, expandIncludes } from "./includes.js";
import { reservedAssetReason, reservedRouteReason } from "./reserved-routes.js";

/**
 * Maximum HTML element nesting depth allowed in one page. The real corpus nests
 * a handful of levels (tables inside tabs inside gates); the rehype sanitizer
 * walks the tree recursively, so pathological nesting must fail here with an
 * attributed issue instead of a bare RangeError mid-build.
 */
const MAX_HTML_NESTING_DEPTH = 100;

/**
 * Maximum length of a `premium_callout` frontmatter value. It renders as a
 * short note above a gated section, not a place for a whole page of prose.
 */
const MAX_PREMIUM_CALLOUT_CHARS = 1000;

/**
 * The range of a `toc_depth` frontmatter value: the deepest heading level the
 * rendered page's "On this page" list shows. h1 is the page title and never
 * listed, so 2 is the shallowest useful cap; Markdown has no h7.
 */
const MIN_TOC_DEPTH = 2;
const MAX_TOC_DEPTH = 6;

/**
 * "This version has no docs/experiments.json" is a property of the corpus, not
 * of a page or a version, so it is worth saying exactly once per process. A
 * multi-version build syncs six versions of the same repository; six identical
 * lines say nothing the first does not, and train a reader to skip sync
 * warnings. The warning is also deferred until a page actually uses a
 * `data-feature` marker: with no marker anywhere, the missing list validates
 * nothing and there is no defect to report.
 */
let warnedMissingExperiments = false;

function warnMissingExperiments(): void {
  if (warnedMissingExperiments) return;
  warnedMissingExperiments = true;
  console.warn(
    "[sync] this version has no docs/experiments.json; data-feature flags are not validated",
  );
}

/**
 * Options for `syncDocSource`.
 *
 * `contentDir` and `publicDir` are the only required inputs: one version's
 * Markdown and `meta.json` are written under `contentDir` (the app's
 * `fumadocs-mdx` content root), and its images are copied under `publicDir` at
 * the root-absolute path they are served from: under the version's own
 * `baseUrl` prefix, so a version's pages only ever load that version's images.
 */
export interface SyncDocSourceOptions {
  /** Content root the version's `.md` + `meta.json` are written to. */
  contentDir: string;
  /** Public root images are copied into, at their served path. */
  publicDir: string;
  /**
   * URL prefix baked into rewritten inter-doc links so they carry the version
   * prefix (for example `/v2.19`). Empty (the default) is the mainline version
   * at the site root. A trailing slash is ignored. Pass `versionBaseUrl(version)`
   * from `@coder/docs-next`.
   *
   * Images live under the same prefix: `images/x.png` is copied to
   * `publicDir/v2.19/images/x.png` and referenced as `/v2.19/images/x.png`, so
   * each version serves its own copy and the router answers the request from
   * that version's archive. An unprefixed image URL would be answered by the
   * mainline instead, which shows another version's file or a 404 for an image
   * the mainline does not have.
   */
  baseUrl?: string;
  /**
   * Title for the root (`""`) page, overriding the title extracted from its
   * source. The coder/coder corpus titles its README "About" for the coder.com
   * landing page but renders it as "Home" in the sidebar; a consumer passes
   * `rootTitle: "Home"` to match.
   */
  rootTitle?: string;
  /**
   * A whole document `<title>` per page route (relative to `baseUrl`, `""` for
   * the root), written as `seo_title` frontmatter. The page's `title`, and so its
   * H1, sidebar label and search record, stay as they are. Each value must pass
   * `isSeoTitle`, and a route the source does not publish fails the sync.
   */
  seoTitles?: Readonly<Record<string, string>>;
  /**
   * Resolve a repo-relative path that escapes the docs corpus (for example a
   * `../../coderd` source-tree link) to an absolute URL, typically a GitHub
   * `blob`/`tree` link at the version's ref. Omitted, such links are left
   * unchanged. Offline exports keep external links as-is by decision, dead in
   * the air gap but honest about where the content lives.
   */
  sourceLink?: (repoRel: string) => string | null;
  /**
   * Absolute URLs the source publishes its own pages under, such as
   * `https://coder.com/docs/code-server/latest`. A link under one is rewritten
   * to the page route it names, under `baseUrl`, or reported as an unmapped
   * link. The longest prefix wins and matches whole path segments only.
   */
  selfUrlPrefixes?: readonly string[];
  /**
   * Routes, relative to `baseUrl`, that another source or output owns, such as
   * `code-server` for the code-server docs synced beside this corpus. A page or
   * asset at or under one is a reserved-path issue, as for the app's own routes.
   */
  extraReservedRoutes?: readonly string[];
  /**
   * Build the sidebar from the manifest's nesting instead of the directory
   * tree, for a flat docs folder whose hierarchy lives only in the manifest.
   * URLs stay flat. A corpus with subdirectories is refused.
   */
  nestFromManifest?: boolean;
  /**
   * Serve images from this remote base (`${imageRemote}/${rel}`) instead of
   * copying them locally. Empty (the default) copies every image under
   * `publicDir` for a self-contained bundle.
   */
  imageRemote?: string;
  /**
   * Remove `contentDir` before writing for a clean re-sync. Defaults to true.
   * Only content is cleaned: images are additive under `publicDir` (which may
   * be shared across versions), so an image deleted or renamed upstream leaves
   * its old copy behind until `publicDir` itself is rebuilt.
   */
  clean?: boolean;
  /** Throw `DocSyncError` when any blocking issue is found. Defaults to true. */
  strict?: boolean;
}

/**
 * Content defects collected during a sync. Each would otherwise ship silently
 * (a dead link, a broken image, a blanked page, a dropped sidebar entry), so in
 * strict mode any non-empty group fails the sync via `DocSyncError`.
 */
/**
 * Set on a line-level issue found in content a page pulled in with
 * `<include>`: `source` and `line` then name the included file, and `via` the
 * page whose output carries the defect.
 */
interface IncludedVia {
  via?: string;
}

export interface SyncIssues {
  /** Inter-doc `.md` links that resolve to no synced page. */
  unmappedLinks: { source: string; target: string }[];
  /** Image references with no matching image in the `DocSource`. */
  unresolvedImages: { source: string; target: string }[];
  /** Files with an HTML comment opened with `<!--` that never closes. */
  unclosedComments: ({ source: string; line: number } & IncludedVia)[];
  /**
   * Files with a raw-text element (`script`, `style`, `iframe`, `textarea`,
   * `title`, `xmp`) opened but never closed. rehype-raw parses such an opener
   * as swallowing every following block, which the sanitizer then strips.
   */
  unclosedRawText: ({ source: string; line: number; tag: string } & IncludedVia)[];
  /**
   * Files with a tag whose closing ">" never arrives by end of file (a
   * non-raw-text name, e.g. `<div a="` left open). parse5's tokenizer stays
   * inside the tag to end of input, so the rest of the page is swallowed
   * exactly as with an unclosed raw-text element.
   */
  unterminatedTags: ({ source: string; line: number; tag: string } & IncludedVia)[];
  /**
   * `<include>` elements in any shape other than the supported
   * `<include>path</include>` line (inline, with attributes, split across
   * lines). fumadocs-mdx's remarkInclude would resolve one as a build-machine
   * file read the day the pipeline emits `.mdx`, so lenient mode strips it.
   */
  includeElements: ({ source: string; line: number } & IncludedVia)[];
  /**
   * `<include>path</include>` lines that were not expanded: the path is not a
   * relative path to a `.md` file inside docs/, names no synced file, forms a
   * cycle, or nests deeper than `MAX_INCLUDE_DEPTH`. Lenient mode blanks the line.
   */
  unresolvedIncludes: ({
    source: string;
    line: number;
    target: string;
    reason: string;
  } & IncludedVia)[];
  /** Files whose HTML element nesting exceeds `MAX_HTML_NESTING_DEPTH`. */
  excessiveNesting: ({ source: string; line: number; depth: number } & IncludedVia)[];
  /** Files whose blockquote or list nesting exceeds `MAX_MARKDOWN_NESTING_DEPTH`. */
  excessiveContainerNesting: ({ source: string; line: number; depth: number } & IncludedVia)[];
  /** Pages and assets at a URL the docs apps own (`api/search`, `llms.txt`, `_next`, ...). */
  reservedPaths: { source: string; path: string; reason: string }[];
  /** Files whose leading `---` block is not valid YAML frontmatter. */
  malformedFrontmatter: { source: string; reason: string }[];
  /** Output paths claimed by more than one source file. */
  outputCollisions: { outRel: string; sources: string[] }[];
  /** Manifest routes with no backing source file. */
  missingManifestRoutes: { route: string; path: string | null }[];
  /**
   * Images copied over an existing `publicDir` file with different bytes, with
   * the incoming source path (the prior writer is unknown). Advisory only,
   * never a strict failure. Each version copies under its own `baseUrl`, so
   * versions sharing one `publicDir` never collide; this only fires when two
   * syncs with the same `baseUrl` write the same path, such as a re-sync over
   * an earlier `publicDir` after an image changed.
   */
  imageCollisions: { path: string; source: string }[];
  /**
   * Manifest route nodes a lenient `parseManifest` skipped, from
   * `DocSource.manifestIssues`. Advisory only, like `imageCollisions`: the
   * manifest mode follows the version's own pipeline policy
   * (`resolveVersionPipeline`), not this sync's `strict` option, so its skips
   * never fail a strict sync even for a caller that sets `strict` without
   * also deriving it from the version's pipeline.
   */
  invalidManifestNodes: ManifestIssue[];
  /**
   * `<div class="tab">`, a typo for the `tabs` opener that renders its tab headings as real
   * headings. Advisory only, like `imageCollisions`: published versions already carry it.
   */
  tabClassTypos: ({ source: string; line: number } & IncludedVia)[];
  /**
   * Tags in prose, such as a `<port>` placeholder, that are neither HTML nor a mapped
   * component. The sanitizer deletes them, so the reader never sees them.
   */
  unknownProseTags: ({ source: string; line: number; tag: string } & IncludedVia)[];
  /**
   * Conditional-content markers the MDX pipeline will not rewrite. Left alone
   * they are hidden from every reader by the theme's fail-closed rule, so the
   * page silently loses a section. Strict (fatal) on every version including
   * `latest`, like unmapped links: a marker mistake must never ship a page
   * with a hole in it. If advisory-on-`latest` is ever wanted, ride the
   * `imageCollisions` advisory mechanism rather than inventing a parallel one.
   */
  conditionalMarkers: ({
    source: string;
    line: number;
    marker: string;
    reason: string;
  } & IncludedVia)[];
  /**
   * `data-feature` flags a page names that this version's `docs/experiments.json`
   * does not list. Strict (fatal) exactly when the version has an experiments
   * list to check against: the in-product `Experimental` component hides an
   * unknown flag's section forever, so a typo or a removed flag must never ship
   * silently. Empty (never populated) when the version has none; see
   * `SyncResult.experimentsValidated`.
   */
  unknownExperiments: ({ source: string; line: number; flag: string } & IncludedVia)[];
  /**
   * Pages whose `premium_callout` frontmatter is not non-empty Markdown of at
   * most `MAX_PREMIUM_CALLOUT_CHARS` characters.
   */
  invalidPremiumCallout: { source: string; reason: string }[];
  /**
   * Pages whose `toc_depth` frontmatter is not an integer from
   * `MIN_TOC_DEPTH` to `MAX_TOC_DEPTH`. Strict (fatal): the page schema
   * would reject the value at the Next build anyway, with an error that
   * cannot name the source file; this report can.
   */
  invalidTocDepth: { source: string; reason: string }[];
  /**
   * Manifest `state` values (`["premium"]`, `["beta"]`, ...) that
   * `DOC_STATES` does not know. Strict (fatal): the page schema would reject
   * the value at the Next build anyway, and an unknown state has no label or
   * colour to render as a pill.
   */
  invalidState: { source: string; value: string }[];
  /**
   * Pages whose `_openapi` frontmatter is not `{ method }` with an HTTP
   * method, plus an optional `deprecated: true`, the only shape the sidebar reads.
   */
  invalidOpenApi: { source: string; reason: string }[];
}

/** Summary returned by a successful `syncDocSource`. */
export interface SyncResult {
  pagesWritten: number;
  metaFilesWritten: number;
  imagesCopied: number;
  /**
   * Intrinsic width and height of every copied image, keyed by served path
   * (`/images/x.png`, or `/v2.19/images/x.png` under a `baseUrl`), for the MDX
   * pipeline's `imageSizes` option. Files the
   * probe cannot read (videos, unknown formats) are absent, and so is
   * everything under `imageRemote`.
   */
  imageSizes: Record<string, { width: number; height: number }>;
  /** Files present in the source but omitted because the manifest omits them. */
  skippedNonManifest: number;
  /**
   * Route of every page written, relative to `baseUrl`: `""` for the root
   * page, otherwise slash-joined segments with no leading slash
   * (`"admin/users"`). These are the routes inter-doc links were rewritten
   * to, so a consumer answering "does this version have page X" from them
   * (the version switcher under the per-version build) matches the URLs.
   */
  pages: string[];
  /**
   * Each written page's last change, keyed by its `pages` route: the newest
   * `DocSource.lastModified` date among its own file and every file it
   * includes. A page with any undated source is left out.
   */
  lastModified: Record<string, string>;
  issues: SyncIssues;
  /**
   * Whether `data-feature` flags were checked against a real
   * `docs/experiments.json`. False for a version with no such file (a ref that
   * predates it), where flags are synced unchecked, with one warning logged.
   */
  experimentsValidated: boolean;
}

/**
 * Thrown by `syncDocSource` in strict mode when the content has blocking issues.
 * The `issues` are attached so a caller can inspect or reformat them; the message
 * lists each defect with the source that carries it.
 */
export class DocSyncError extends Error {
  issues: SyncIssues;
  constructor(issues: SyncIssues) {
    super(formatIssues(issues));
    this.name = "DocSyncError";
    this.issues = issues;
  }
}

function emptyIssues(): SyncIssues {
  return {
    unmappedLinks: [],
    unresolvedImages: [],
    unclosedComments: [],
    unclosedRawText: [],
    unterminatedTags: [],
    includeElements: [],
    unresolvedIncludes: [],
    excessiveNesting: [],
    excessiveContainerNesting: [],
    reservedPaths: [],
    malformedFrontmatter: [],
    outputCollisions: [],
    missingManifestRoutes: [],
    imageCollisions: [],
    invalidManifestNodes: [],
    tabClassTypos: [],
    unknownProseTags: [],
    conditionalMarkers: [],
    unknownExperiments: [],
    invalidPremiumCallout: [],
    invalidTocDepth: [],
    invalidState: [],
    invalidOpenApi: [],
  };
}

// imageCollisions, invalidManifestNodes and tabClassTypos are deliberately absent: all are
// advisory only (see SyncIssues).
function hasIssues(i: SyncIssues): boolean {
  return (
    i.unmappedLinks.length > 0 ||
    i.unresolvedImages.length > 0 ||
    i.unclosedComments.length > 0 ||
    i.unclosedRawText.length > 0 ||
    i.unterminatedTags.length > 0 ||
    i.includeElements.length > 0 ||
    i.unresolvedIncludes.length > 0 ||
    i.excessiveNesting.length > 0 ||
    i.excessiveContainerNesting.length > 0 ||
    i.reservedPaths.length > 0 ||
    i.malformedFrontmatter.length > 0 ||
    i.outputCollisions.length > 0 ||
    i.missingManifestRoutes.length > 0 ||
    i.unknownProseTags.length > 0 ||
    i.conditionalMarkers.length > 0 ||
    i.unknownExperiments.length > 0 ||
    i.invalidPremiumCallout.length > 0 ||
    i.invalidTocDepth.length > 0 ||
    i.invalidState.length > 0 ||
    i.invalidOpenApi.length > 0
  );
}

function at(u: { source: string; line: number } & IncludedVia): string {
  return `${u.source}:${u.line}${u.via ? ` (included by ${u.via})` : ""}`;
}

function formatIssues(i: SyncIssues): string {
  const parts: string[] = [];
  if (i.unmappedLinks.length > 0) {
    parts.push(
      `${i.unmappedLinks.length} inter-doc link(s) resolve to no synced page:\n${i.unmappedLinks
        .map((u) => `  ${u.source} -> ${u.target}`)
        .join("\n")}`,
    );
  }
  if (i.unresolvedImages.length > 0) {
    parts.push(
      `${i.unresolvedImages.length} image reference(s) resolve to no source image:\n${i.unresolvedImages
        .map((u) => `  ${u.source} -> ${u.target}`)
        .join("\n")}`,
    );
  }
  if (i.unclosedComments.length > 0) {
    parts.push(
      `${i.unclosedComments.length} unterminated HTML comment(s):\n${i.unclosedComments
        .map((u) => `  ${at(u)}`)
        .join("\n")}`,
    );
  }
  if (i.unclosedRawText.length > 0) {
    parts.push(
      `${i.unclosedRawText.length} unclosed raw-text element(s) (swallows the rest of the page):\n${i.unclosedRawText
        .map((u) => `  ${at(u)} <${u.tag}>`)
        .join("\n")}`,
    );
  }
  if (i.unterminatedTags.length > 0) {
    parts.push(
      `${i.unterminatedTags.length} tag(s) never terminated by ">" (swallows the rest of the page):\n${i.unterminatedTags
        .map((u) => `  ${at(u)} <${u.tag}>`)
        .join("\n")}`,
    );
  }
  if (i.includeElements.length > 0) {
    parts.push(
      `${i.includeElements.length} <include> element(s) in an unsupported form (write <include>path</include> alone on its line):\n${i.includeElements
        .map((u) => `  ${at(u)}`)
        .join("\n")}`,
    );
  }
  if (i.unresolvedIncludes.length > 0) {
    parts.push(
      `${i.unresolvedIncludes.length} include(s) not expanded (a relative path to a .md file inside docs/, at most ${MAX_INCLUDE_DEPTH} deep, no cycles):\n${i.unresolvedIncludes
        .map((u) => `  ${at(u)} <include>${u.target}</include>: ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.excessiveNesting.length > 0) {
    parts.push(
      `${i.excessiveNesting.length} file(s) with HTML nested deeper than ${MAX_HTML_NESTING_DEPTH} levels:\n${i.excessiveNesting
        .map((u) => `  ${at(u)} (depth ${u.depth})`)
        .join("\n")}`,
    );
  }
  if (i.excessiveContainerNesting.length > 0) {
    parts.push(
      `${i.excessiveContainerNesting.length} file(s) with blockquotes or lists nested deeper than ${MAX_MARKDOWN_NESTING_DEPTH} levels:\n${i.excessiveContainerNesting
        .map((u) => `  ${at(u)} (depth ${u.depth})`)
        .join("\n")}`,
    );
  }
  if (i.reservedPaths.length > 0) {
    parts.push(
      `${i.reservedPaths.length} page(s) or asset(s) at a URL the docs apps own:\n${i.reservedPaths
        .map((u) => `  ${u.source} -> /${u.path}: ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.malformedFrontmatter.length > 0) {
    parts.push(
      `${i.malformedFrontmatter.length} file(s) with invalid YAML frontmatter:\n${i.malformedFrontmatter
        .map((u) => `  ${u.source}: ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.outputCollisions.length > 0) {
    parts.push(
      `${i.outputCollisions.length} output path(s) claimed by multiple sources:\n${i.outputCollisions
        .map((u) => `  ${u.outRel} <- ${u.sources.join(", ")}`)
        .join("\n")}`,
    );
  }
  if (i.missingManifestRoutes.length > 0) {
    parts.push(
      `${i.missingManifestRoutes.length} manifest route(s) with no backing file:\n${i.missingManifestRoutes
        .map(
          // Only .md pages are emitted; name that constraint when it is the
          // cause, so a manifest route backed by an .mdx source fails loudly
          // instead of reading as a missing file.
          (u) =>
            `  ${u.route || "(root)"} <- ${u.path ?? "(no path)"}${
              u.path?.toLowerCase().endsWith(".mdx")
                ? " (.mdx sources are not synced; only .md pages are emitted)"
                : ""
            }`,
        )
        .join("\n")}`,
    );
  }
  if (i.unknownProseTags.length > 0) {
    parts.push(
      `${i.unknownProseTags.length} unknown tag(s) in prose that the sanitizer deletes, such as a <placeholder> (put each in inline code or write "&lt;"):\n${i.unknownProseTags
        .map((u) => `  ${at(u)} <${u.tag}>`)
        .join("\n")}`,
    );
  }
  if (i.conditionalMarkers.length > 0) {
    parts.push(
      `${i.conditionalMarkers.length} conditional-content marker(s) that will not render as a gate:\n${i.conditionalMarkers
        .map((u) => `  ${at(u)}: ${u.marker}\n    ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.unknownExperiments.length > 0) {
    parts.push(
      `${i.unknownExperiments.length} experimental-content marker(s) name a flag this version does not define (see docs/experiments.json):\n${i.unknownExperiments
        .map((u) => `  ${at(u)}: ${u.flag}`)
        .join("\n")}`,
    );
  }
  if (i.invalidPremiumCallout.length > 0) {
    parts.push(
      `${i.invalidPremiumCallout.length} page(s) with an invalid premium_callout (Markdown, non-empty, at most 1000 characters):\n${i.invalidPremiumCallout
        .map((u) => `  ${u.source}: ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.invalidTocDepth.length > 0) {
    parts.push(
      `${i.invalidTocDepth.length} page(s) with an invalid toc_depth (an integer from ${MIN_TOC_DEPTH} to ${MAX_TOC_DEPTH}):\n${i.invalidTocDepth
        .map((u) => `  ${u.source}: ${u.reason}`)
        .join("\n")}`,
    );
  }
  if (i.invalidState.length > 0) {
    parts.push(
      `${i.invalidState.length} page(s) whose manifest state is not one of ${DOC_STATE_IDS.map((id) => JSON.stringify(id)).join(", ")}:\n${i.invalidState
        .map((u) => `  ${u.source}: ${JSON.stringify(u.value)}`)
        .join("\n")}`,
    );
  }
  if (i.invalidOpenApi.length > 0) {
    parts.push(
      `${i.invalidOpenApi.length} page(s) with an invalid _openapi:\n${i.invalidOpenApi
        .map((u) => `  ${u.source}: ${u.reason}`)
        .join("\n")}`,
    );
  }
  return `docs sync found ${parts.length} blocking issue group(s):\n${parts.join("\n\n")}`;
}

function yamlString(s: string): string {
  return JSON.stringify(String(s));
}

/**
 * Materialize one version's `DocSource` onto disk as a Fumadocs content tree.
 *
 * Given the raw files, coder/coder manifest, and resolved images a versions
 * provider returns, this writes:
 *
 * - `contentDir/**\/*.md`: each manifest page as Markdown, with its
 *   `<include>path</include>` lines expanded first, an injected
 *   frontmatter `title` (and `description`, the manifest node's `state`
 *   list when it has one, and `nav_title` when the manifest node's own
 *   title is a code title that differs from the page's), the leading H1
 *   stripped, inter-doc
 *   links rewritten to their routes (prefixed by `baseUrl`), image links pointed
 *   at their served path, and the string-level transforms the MDX pipeline
 *   relies on (fence, step-heading, and comment normalization, plus void-tag
 *   self-closing; the `.mdx`-forward brace/angle escapes are deferred).
 * - `contentDir/**\/meta.json`: per-directory ordering derived from the manifest.
 * - `publicDir/<baseUrl>/**`: every image, copied to its served path under the
 *   version's own prefix (unless `imageRemote` serves them remotely).
 *
 * Only pages named by the manifest are written, so the generated sidebar matches
 * `manifest.json` exactly. The build-time MDX pipeline (`coderMdxOptions` in
 * `@coder/docs-transforms`) handles the structural transforms (callouts, tabs,
 * accordions, step grouping, highlighting); this sync handles everything that
 * needs the whole-corpus view (routing, link rewriting, titles).
 *
 * Validation runs before anything is written: in strict mode (the default) any
 * content defect throws `DocSyncError` with the previous output left untouched,
 * rather than shipping silently. The write is idempotent: `contentDir` is
 * cleared first (disable with `clean: false`).
 */
export async function syncDocSource(
  source: DocSource,
  options: SyncDocSourceOptions,
): Promise<SyncResult> {
  const { contentDir, publicDir } = options;
  // contentDir is removed wholesale on a clean re-sync, so a misconfigured
  // value ("" resolves to the cwd; "/" is the filesystem root) must never
  // reach the rm below.
  const resolvedContent = contentDir ? path.resolve(contentDir) : "";
  if (!contentDir || resolvedContent === path.parse(resolvedContent).root) {
    throw new Error(
      `@coder/docs-build: refusing to sync into contentDir ${JSON.stringify(contentDir)}; pass a dedicated content directory`,
    );
  }
  let baseUrl = options.baseUrl ?? "";
  while (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);
  // baseUrl also names the directory under publicDir the images are copied
  // into, so it must stay a plain root-absolute prefix.
  if (
    baseUrl !== "" &&
    (!baseUrl.startsWith("/") ||
      baseUrl
        .slice(1)
        .split("/")
        .some(
          (segment) =>
            segment === "" || segment === "." || segment === ".." || segment.includes("\\"),
        ))
  ) {
    throw new Error(
      `@coder/docs-build: baseUrl must be "" or a root-absolute prefix such as "/v2.19": ${JSON.stringify(options.baseUrl)}`,
    );
  }
  // The served path of a docs-relative image: under the version's own prefix.
  const imageHref = (rel: string): string => `${baseUrl}/${rel}`;
  const imageRemote = options.imageRemote ?? "";
  const clean = options.clean ?? true;
  const strict = options.strict ?? true;
  const selfUrlPrefixes = options.selfUrlPrefixes ?? [];
  for (const prefix of selfUrlPrefixes) {
    if (!/^https?:\/\/[^/?#]+/i.test(prefix)) {
      throw new Error(
        `@coder/docs-build: selfUrlPrefixes entries must be absolute http(s) URLs: ${JSON.stringify(prefix)}`,
      );
    }
  }
  const extraReserved = (options.extraReservedRoutes ?? []).map(trimSlashes);
  if (extraReserved.some((route) => route === "")) {
    throw new Error("@coder/docs-build: extraReservedRoutes entries must name a route");
  }

  const routeHref = (route: string): string => {
    const suffix = route === "" ? "" : `/${route}`;
    return `${baseUrl}${suffix}` || "/";
  };

  const issues = emptyIssues();
  issues.invalidManifestNodes = [...(source.manifestIssues ?? [])];

  // pass 1: map every markdown file to its output path + route.
  const contentByRel = new Map(source.files.map((file) => [file.path, file.content]));
  const allMd = source.files.map((file) => file.path).filter((rel) => rel.endsWith(".md"));
  if (options.nestFromManifest) {
    const nested = allMd.filter((rel) => rel.includes("/"));
    if (nested.length > 0) {
      throw new Error(
        `@coder/docs-build: nestFromManifest needs a flat docs folder, but these pages are in subdirectories: ${nested.join(", ")}`,
      );
    }
  }
  const dirRoutes = buildDirRoutes(allMd);
  const { fileMap, collisions } = buildFileMap(allMd, dirRoutes);

  // pass 2: manifest-driven titles, descriptions, and ordering.
  const model = buildManifestModel(source.manifest, dirRoutes);
  const { manifestMeta, manifestPathByRoute, routeOrder } = model;

  // Restrict output to manifest pages so the generated sidebar mirrors the
  // manifest; orphan files under the corpus are intentionally not emitted.
  const manifestMd = allMd.filter((rel) => {
    const mapped = fileMap.get(rel);
    return mapped ? routeOrder.has(mapped.route) : false;
  });
  const manifestSet = new Set(manifestMd);
  const manifestRoutes = new Set(manifestMd.map((rel) => fileMap.get(rel)?.route));
  const seoTitles = new Map(Object.entries(options.seoTitles ?? {}));
  for (const [route, value] of seoTitles) {
    if (!isSeoTitle(value)) {
      throw new Error(
        `@coder/docs-build: seoTitles[${JSON.stringify(route)}] must be one non-blank line of at most ${MAX_SEO_TITLE_CHARS} characters`,
      );
    }
  }
  const staleSeoRoutes = [...seoTitles.keys()].filter((route) => !manifestRoutes.has(route));
  if (staleSeoRoutes.length > 0) {
    throw new Error(
      `@coder/docs-build: seoTitles names route(s) the source does not publish: ${staleSeoRoutes.map((route) => JSON.stringify(route)).join(", ")}`,
    );
  }

  // Two sources mapping to one output silently overwrite; only manifest pages
  // are written, so flag a collision only when it involves one.
  issues.outputCollisions = collisions
    .map(({ outRel, sources }) => ({
      outRel,
      sources: sources.filter((rel) => manifestSet.has(rel)),
    }))
    .filter(({ sources }) => sources.length > 1);

  for (const rel of manifestMd) {
    const route = fileMap.get(rel)?.route;
    const reason = route === undefined ? null : reservedRouteReason(route, extraReserved);
    if (route !== undefined && reason !== null) {
      issues.reservedPaths.push({ source: rel, path: route, reason });
    }
  }
  for (const image of source.images) {
    const servedPath = image.path.replace(/^\/+/, "");
    const reason = reservedAssetReason(servedPath, extraReserved);
    if (reason !== null)
      issues.reservedPaths.push({ source: servedPath, path: servedPath, reason });
  }

  // A manifest route with no backing file is dropped from the sidebar with no
  // page; collect each so a stale manifest entry fails the sync.
  const backedRoutes = new Set(
    allMd.map((rel) => fileMap.get(rel)?.route).filter((r): r is string => r !== undefined),
  );
  issues.missingManifestRoutes = findUnbackedManifestRoutes(
    routeOrder,
    manifestPathByRoute,
    backedRoutes,
  );

  // Images: index by the docs-relative path a link resolves to. The copy to
  // publicDir happens in the write phase below, after validation.
  const imagesByRel = new Map<string, DocImage>(
    source.images.map((image) => [image.path.replace(/^\/+/, ""), image]),
  );

  // A fresh rewrite context per file closes over the source path so an unmapped
  // link or unresolved image is attributed to the doc it appears in.
  const createRewriteCtx = (sourceRel: string): RewriteContext => ({
    imageRemote,
    resolveMd: (resolvedRel) => {
      const mapped = fileMap.get(resolvedRel);
      if (mapped) return routeHref(mapped.route);
      issues.unmappedLinks.push({ source: sourceRel, target: resolvedRel });
      return null;
    },
    copyImage: (resolvedRel) => {
      if (imagesByRel.has(resolvedRel)) return imageHref(resolvedRel);
      issues.unresolvedImages.push({ source: sourceRel, target: resolvedRel });
      return null;
    },
    sourceLink: options.sourceLink,
    selfUrlPrefixes,
    resolveRoute: (route, url) => {
      if (manifestRoutes.has(route)) return routeHref(route);
      issues.unmappedLinks.push({ source: sourceRel, target: url });
      return null;
    },
  });

  // pass 3: rewrite content in memory. Writes happen only after validation so
  // a strict failure never cleans away or partially overwrites the previous
  // good output.
  // The version's known data-feature flags, computed once: see the flag
  // validation below, per page.
  const knownFlags = source.experiments ? new Set(source.experiments.map((e) => e.id)) : undefined;
  const pageWrites: { outRel: string; route: string; out: string; modified?: string }[] = [];
  for (const rel of manifestMd) {
    const mapped = fileMap.get(rel);
    const authored = contentByRel.get(rel);
    if (!mapped || authored === undefined) continue;
    const { outRel, route } = mapped;

    // Includes are expanded first so every check and transform below sees the
    // page as published; issue lines are mapped back to the file that has them.
    const expanded = expandIncludes(rel, authored, contentByRel);
    // Before title extraction, so a heading doctoc duplicated is not the title.
    const raw = stripBadgeLines(stripDoctoc(expanded.content));
    const locate = (line: number): { source: string; line: number } & IncludedVia => {
      const origin = expanded.origins[line - 1];
      if (!origin) return { source: rel, line };
      return origin.file === rel
        ? { source: rel, line: origin.line }
        : { source: origin.file, line: origin.line, via: rel };
    };
    for (const p of expanded.problems) {
      issues.unresolvedIncludes.push({
        source: p.file,
        line: p.line,
        target: p.target,
        reason: p.reason,
        ...(p.file === rel ? {} : { via: rel }),
      });
    }

    let extracted: ReturnType<typeof extractTitle>;
    try {
      extracted = extractTitle(raw, route, manifestMeta);
    } catch (err) {
      // A named frontmatter defect fails the sync below; anything else is a bug.
      if (!(err instanceof FrontmatterError)) throw err;
      issues.malformedFrontmatter.push({ source: rel, reason: err.reason });
      continue;
    }
    const {
      title: extractedTitle,
      h1Line,
      frontmatterEnd,
      description: fmDescription,
      premiumCalloutRaw,
      tocDepthRaw,
      openapiRaw,
    } = extracted;
    const title =
      route === "" && options.rootTitle !== undefined ? options.rootTitle : extractedTitle;

    // Comments are stripped from the raw content first: stripHtmlComments
    // preserves line count, so extractTitle's frontmatter/H1 indices below stay
    // valid and a reported unclosed-comment line refers to the source file the
    // author edits, not an internal post-strip body.
    // The legacy release calendar is delimited by comments, so it becomes the
    // releases-table marker before they are stripped.
    const stripped = stripHtmlComments(rewriteLegacyReleaseCalendar(raw));
    if (stripped.unclosedCommentLine !== null) {
      issues.unclosedComments.push(locate(stripped.unclosedCommentLine));
    }

    // Structural HTML validation on the comment-stripped, line-count-preserved
    // content, so its reported lines match the source file too. Frontmatter
    // lines are blanked first (they are dropped just below anyway) so YAML that
    // merely mentions a tag cannot trip the scan.
    let scanInput = stripped.content;
    if (frontmatterEnd > 0) {
      const scanLines = scanInput.split("\n");
      for (let i = 0; i < frontmatterEnd && i < scanLines.length; i++) scanLines[i] = "";
      scanInput = scanLines.join("\n");
    }
    const scanned = scanHtmlContent(scanInput);
    if (scanned.unclosedRawText !== null) {
      issues.unclosedRawText.push({
        ...locate(scanned.unclosedRawText.line),
        tag: scanned.unclosedRawText.tag,
      });
    }
    if (scanned.unterminatedTag !== null) {
      issues.unterminatedTags.push({
        ...locate(scanned.unterminatedTag.line),
        tag: scanned.unterminatedTag.tag,
      });
    }
    for (const line of scanned.includeLines) {
      issues.includeElements.push(locate(line));
    }
    if (scanned.maxNestingDepth > MAX_HTML_NESTING_DEPTH) {
      issues.excessiveNesting.push({
        ...locate(scanned.maxNestingLine),
        depth: scanned.maxNestingDepth,
      });
    }

    // Checked before anything parses the page: the parser itself is the first
    // thing deep nesting breaks, so a page over the cap goes no further.
    const nesting = scanMarkdownNesting(scanned.content);
    if (nesting.maxDepth > MAX_MARKDOWN_NESTING_DEPTH) {
      issues.excessiveContainerNesting.push({ ...locate(nesting.line), depth: nesting.maxDepth });
      continue;
    }

    // Gates and deployment values are rewritten at compile time only when they
    // match the authoring grammar exactly. A near miss renders as inert HTML
    // that the theme then hides, so report it here with a line the author can
    // find rather than shipping a page with a hole in it. The scan runs on the
    // same frontmatter-blanked, line-count-preserved content as the structural
    // scan above (with any <include> already removed), so a `description:`
    // that merely mentions the syntax is metadata, not markup, and defect
    // lines still point at the file the author edits.
    for (const defect of findConditionalMarkerDefects(scanned.content)) {
      issues.conditionalMarkers.push({ ...defect, ...locate(defect.line) });
    }
    for (const { line } of findTabClassTypos(scanned.content)) {
      issues.tabClassTypos.push(locate(line));
    }
    for (const { line, tag } of findUnknownProseTags(scanned.content)) {
      issues.unknownProseTags.push({ ...locate(line), tag });
    }

    // Flags a page names must exist for this version, or the in-product
    // Experimental component would hide the section forever. Validation needs
    // the version's list; a ref that predates experiments.json is synced with
    // one warning instead of failing every historical version.
    const pageFlags = findFeatureFlags(scanned.content);
    if (knownFlags === undefined && pageFlags.length > 0) warnMissingExperiments();
    for (const { flag, line } of pageFlags) {
      if (knownFlags && !knownFlags.has(flag)) {
        issues.unknownExperiments.push({ ...locate(line), flag });
      }
    }
    const experimentNames = Object.fromEntries(
      [...new Set(pageFlags.map((f) => f.flag))].map((flag) => [
        flag,
        experimentDisplayName(source.experiments ?? [], flag),
      ]),
    );

    // Validated against the raw frontmatter value, not the picked/narrowed
    // one: `pick` already collapses "absent", "empty", and "not a string"
    // into the same null, so checking the picked value here could never see
    // a present-but-malformed premium_callout (a number, a YAML list, an
    // empty or whitespace-only string) and would silently ship the page with
    // its default callout instead of reporting the author's mistake.
    let premiumCallout: string | null = null;
    if (premiumCalloutRaw !== undefined) {
      if (
        typeof premiumCalloutRaw === "string" &&
        premiumCalloutRaw.trim() !== "" &&
        premiumCalloutRaw.length <= MAX_PREMIUM_CALLOUT_CHARS
      ) {
        premiumCallout = premiumCalloutRaw;
      } else {
        issues.invalidPremiumCallout.push({
          source: rel,
          reason: `premium_callout must be non-empty Markdown of at most ${MAX_PREMIUM_CALLOUT_CHARS} characters`,
        });
      }
    }

    // Same terms as premium_callout: the raw value, so a present-but-wrong one
    // (a quoted "4", a fraction, 7) is reported rather than silently dropped
    // and the page shipped with the default cap the author meant to raise.
    let tocDepth: number | null = null;
    if (tocDepthRaw !== undefined) {
      if (
        typeof tocDepthRaw === "number" &&
        Number.isInteger(tocDepthRaw) &&
        tocDepthRaw >= MIN_TOC_DEPTH &&
        tocDepthRaw <= MAX_TOC_DEPTH
      ) {
        tocDepth = tocDepthRaw;
      } else {
        issues.invalidTocDepth.push({
          source: rel,
          reason: `toc_depth must be an integer from ${MIN_TOC_DEPTH} to ${MAX_TOC_DEPTH} (the deepest heading level the on-page table of contents lists)`,
        });
      }
    }

    let openapiMethod: string | null = null;
    let openapiDeprecated = false;
    if (openapiRaw !== undefined) {
      const keys = isObject(openapiRaw) ? Object.keys(openapiRaw) : [];
      const method =
        isObject(openapiRaw) &&
        keys.every((key) => key === "method" || key === "deprecated") &&
        (openapiRaw.deprecated === undefined || openapiRaw.deprecated === true)
          ? openapiRaw.method
          : undefined;
      openapiDeprecated = isObject(openapiRaw) && openapiRaw.deprecated === true;
      const lower = typeof method === "string" ? method.toLowerCase() : undefined;
      if (isHttpMethod(lower)) {
        openapiMethod = lower;
      } else {
        issues.invalidOpenApi.push({
          source: rel,
          reason: `_openapi must be { method } with one of ${HTTP_METHODS.join(", ")}, and at most deprecated: true`,
        });
      }
    }

    // The manifest's state list, deduped in manifest order; an unknown value
    // is reported and (in lenient mode) dropped, so the page schema never
    // sees a value it cannot render.
    const states: string[] = [];
    for (const value of manifestMeta.get(route)?.state ?? []) {
      if (!isDocState(value)) {
        issues.invalidState.push({ source: rel, value });
      } else if (!states.includes(value)) {
        states.push(value);
      }
    }

    // Strip the leading frontmatter block and the body H1 in one pass so neither
    // survives beneath the injected frontmatter. The scanned content (with any
    // <include> elements removed) carries forward; in strict mode an include
    // already failed above, in lenient mode the recorded strip is the output.
    let body = scanned.content;
    if (frontmatterEnd > 0 || h1Line >= 0) {
      const lines = body.split("\n");
      const drop = new Set<number>();
      for (let i = 0; i < frontmatterEnd; i++) drop.add(i);
      if (h1Line >= 0) {
        drop.add(h1Line);
        let after = h1Line + 1;
        if (lines[after] === "") {
          drop.add(after);
          after++;
        }
        // A decorative `---` directly under the H1 would render as a stray <hr>.
        if (/^---\s*$/.test(lines[after] ?? "")) drop.add(after);
      }
      body = lines.filter((_, i) => !drop.has(i)).join("\n");
    }

    body = rewriteContent(body, rel, createRewriteCtx(rel));
    body = normalizeFences(body);
    body = normalizeStepHeadings(body);
    // The .mdx-forward brace/angle-bracket escapes are NOT applied: the pipeline
    // compiles .md (no JSX/expression parsing, so they buy nothing), and inside
    // a raw HTML block rehype-raw renders the inserted backslash literally,
    // corrupting content like <td>{owner}</td>. Re-add them with the
    // .mdx flip once they are HTML-block aware.
    body = selfCloseVoidElements(body);

    const description = fmDescription || manifestMeta.get(route)?.description;
    // A page's tree label (sidebar, breadcrumbs, prev/next footer) differs
    // from `title` only for the CLI reference hierarchy: a leaf's `title` is
    // its full command, but its manifest node names only its own leaf
    // (`` `disable` `` under `` `coder oauth2-provider dcr disable` ``).
    // Scoped to a manifest title that is itself a code title so this never
    // relabels the many pages elsewhere in the corpus whose manifest and page
    // titles already differ in wording without meaning to say two different
    // things (refer to `navTitlePlugin` in `@coder/docs-next`).
    const manifestTitle = manifestMeta.get(route)?.title;
    const navTitle =
      manifestTitle !== undefined && manifestTitle !== title && isCodeTitle(manifestTitle)
        ? manifestTitle
        : undefined;
    const fm = [`title: ${yamlString(title)}`];
    const seoTitle = seoTitles.get(route);
    if (seoTitle !== undefined) fm.push(`seo_title: ${yamlString(seoTitle)}`);
    if (description) fm.push(`description: ${yamlString(description)}`);
    // The page's own source file upstream, for the reader who wants to fix a
    // typo. The route mapping renames files (`README.md` -> `index.md`,
    // `foo.md` -> `foo/index.md`, a lone `foo/index.md` -> `foo.md`), so the
    // path cannot be recovered at render time: record it here, where the
    // repo-relative path is still in hand.
    // The path goes beside the URL so a renderer can split the URL at its ref
    // even when the ref holds a slash (`release/2.36`).
    const sourcePath = path.posix.join("docs", rel);
    const sourceUrl = options.sourceLink?.(sourcePath);
    if (sourceUrl) {
      fm.push(`source_url: ${yamlString(sourceUrl)}`);
      fm.push(`source_path: ${yamlString(sourcePath)}`);
    }
    if (premiumCallout !== null) fm.push(`premium_callout: ${yamlString(premiumCallout)}`);
    if (states.length > 0) fm.push(`state: ${JSON.stringify(states)}`);
    if (navTitle !== undefined) fm.push(`nav_title: ${yamlString(navTitle)}`);
    if (tocDepth !== null) fm.push(`toc_depth: ${tocDepth}`);
    if (openapiMethod !== null)
      fm.push(
        `_openapi: ${JSON.stringify({ method: openapiMethod, ...(openapiDeprecated ? { deprecated: true } : {}) })}`,
      );
    if (Object.keys(experimentNames).length > 0)
      fm.push(`experiments: ${JSON.stringify(experimentNames)}`);
    const out = `---\n${fm.join("\n")}\n---\n\n${body.replace(/^\n+/, "")}`;
    const modified = newestDate(
      new Set(expanded.origins.map((origin) => origin.file)),
      source.lastModified,
    );
    pageWrites.push({ outRel, route, out, ...(modified === undefined ? {} : { modified }) });
  }

  // pass 4: meta.json per directory, still in memory. Both the flattening and
  // the directory model count only pages that will be written, so a page
  // dropped in lenient mode neither keeps its parent a folder nor is listed.
  const flattened = flattenLoneIndexPages(pageWrites.map((w) => w.outRel));
  for (const w of pageWrites) w.outRel = flattened.get(w.outRel) ?? w.outRel;
  const metas: { dir: string; title: string | null; pagesIndex?: string; pages: string[] }[] =
    options.nestFromManifest
      ? buildManifestNestedMeta(source.manifest, dirRoutes, new Set(pageWrites.map((w) => w.route)))
      : buildMeta(buildDirModel(pageWrites.map((w) => w.outRel)), model);

  // Validation is complete; in strict mode fail before anything touches disk.
  if (strict && hasIssues(issues)) throw new DocSyncError(issues);

  // write phase: clean, pages, metas, images.
  if (clean) {
    await rm(contentDir, { recursive: true, force: true });
  }
  await mkdir(contentDir, { recursive: true });

  let pagesWritten = 0;
  const pages: string[] = [];
  const lastModified: Record<string, string> = {};
  for (const { outRel, route, out, modified } of pageWrites) {
    const dest = path.join(contentDir, outRel);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, out);
    pagesWritten++;
    pages.push(route);
    if (modified !== undefined) lastModified[route] = modified;
  }

  let metaFilesWritten = 0;
  for (const { dir, title, pagesIndex, pages: metaPages } of metas) {
    const metaObj = {
      ...(title ? { title } : {}),
      ...(pagesIndex === undefined ? {} : { pagesIndex }),
      pages: metaPages,
    };
    const dest = path.join(contentDir, dir, "meta.json");
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, `${JSON.stringify(metaObj, null, 2)}\n`);
    metaFilesWritten++;
  }

  // Ship every image, referenced or not, so a hot-linked path never 404s.
  let imagesCopied = 0;
  const imageSizes: Record<string, { width: number; height: number }> = {};
  if (!imageRemote) {
    for (const image of source.images) {
      const rel = image.path.replace(/^\/+/, "");
      // Reported above; lenient mode must not write it over an app-owned URL.
      if (reservedAssetReason(rel, extraReserved) !== null) continue;
      const dest = path.join(publicDir, ...imageHref(rel).slice(1).split("/"));
      await mkdir(path.dirname(dest), { recursive: true });
      // Every version copies under its own baseUrl, so a collision here means
      // an earlier sync with the same baseUrl left a different file behind.
      // Record it — advisory only, never a strict failure (see
      // SyncIssues.imageCollisions) — before overwriting.
      const bytes = await readFile(image.sourcePath);
      const existing = await readFile(dest).catch(() => null);
      if (existing !== null && !existing.equals(bytes)) {
        issues.imageCollisions.push({ path: rel, source: image.sourcePath });
      }
      await cp(image.sourcePath, dest);
      imagesCopied++;
      const size = imageSize(bytes);
      const width = size ? Math.round(size.width) : 0;
      const height = size ? Math.round(size.height) : 0;
      if (width > 0 && height > 0) {
        imageSizes[imageHref(rel)] = { width, height };
      }
    }
  }

  return {
    pagesWritten,
    metaFilesWritten,
    imagesCopied,
    imageSizes,
    skippedNonManifest: allMd.length - manifestMd.length,
    pages,
    lastModified,
    issues,
    experimentsValidated: knownFlags !== undefined,
  };
}

/** The newest of `files`' dates, or undefined when any of them has none. */
function newestDate(
  files: Iterable<string>,
  dates: ReadonlyMap<string, string> | undefined,
): string | undefined {
  if (!dates) return undefined;
  let newest: { date: string; time: number } | undefined;
  for (const file of files) {
    const date = dates.get(file);
    const time = date === undefined ? Number.NaN : Date.parse(date);
    if (date === undefined || Number.isNaN(time)) return undefined;
    if (!newest || time > newest.time) newest = { date, time };
  }
  return newest?.date;
}
