/**
 * Shared content-shape types for the Coder docs engine.
 *
 * These describe one version's content as a versions provider hands it to the
 * engine at build time (refer to `VersionsProvider` in `./versions`). They are
 * pure data contracts with no dependency on the other `@coder/*` packages.
 */

import type { Experiment } from "./experiments.js";
import type { ManifestIssue } from "./manifest.js";

/**
 * One node in coder/coder's `manifest.json` route tree. `title` is always
 * present; `path` is a repo-relative source path (for example
 * `./about/screenshots.md`) and is absent on pure grouping nodes; `children`
 * nests the tree.
 */
export interface ManifestNode {
  title: string;
  path?: string;
  description?: string;
  icon_path?: string;
  /**
   * Availability badges from the manifest (for example `["premium"]`,
   * `["early access"]`, `["beta"]`). Carried through so downstream layers can
   * mark or gate a page; absent on nodes with no badge.
   */
  state?: string[];
  children?: ManifestNode[];
}

/**
 * coder/coder's `docs/manifest.json`: the declared version list and the route
 * tree that drives sidebar and nav order.
 */
export interface Manifest {
  versions: string[];
  routes: ManifestNode[];
}

/**
 * A single content file in a loaded version: a POSIX `path` relative to the
 * version's docs root, and the raw file `content` (Markdown, including
 * frontmatter). Parsing and transformation are the engine's job, not the
 * provider's.
 */
export interface DocFile {
  path: string;
  content: string;
}

/**
 * A resolved image for a loaded version: `path` is the root-absolute URL it is
 * served at (for example `/images/icons/home.svg`); `sourcePath` is the
 * absolute filesystem path the bytes are read or copied from at build.
 */
export interface DocImage {
  path: string;
  sourcePath: string;
}

/**
 * The file extensions the engine treats as servable static media, lowercase
 * and dot-prefixed: the images a page embeds and the videos a `<video>` plays.
 * This is contract: it defines what a versions provider collects into
 * `DocSource.images`, and in turn what the transform layer treats as an asset
 * link to copy rather than a document link to route. The content loader
 * (`@coder/docs-sources`) and the link rewriter (`@coder/docs-transforms`) both
 * consume this one list so they never diverge on what counts as an asset. The
 * name predates the video entries; `DocSource.images` carries both.
 *
 * `VIDEO_EXTENSIONS` is the subset the content loader gives a larger per-file
 * size cap (a screencast is routinely tens of megabytes where an image is
 * not); refer to `readDocTree`'s `maxMediaFileBytes`.
 */
export const VIDEO_EXTENSIONS: readonly string[] = [".mp4", ".webm", ".mov"];

export const IMAGE_EXTENSIONS: readonly string[] = [
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ...VIDEO_EXTENSIONS,
];

/**
 * Per-version redirects: a map from an old slug or path to its replacement. The
 * data lives with the content; resolving it (latest-aliasing, cross-version
 * fallback) is engine behavior, not provider data.
 */
export type RedirectMap = Record<string, string>;

/**
 * One loaded version, as returned by `VersionsProvider.loadVersion`: the raw
 * `files`, the coder/coder `manifest`, the resolved `images`, and an optional
 * `redirects` map.
 */
export interface DocSource {
  files: DocFile[];
  manifest: Manifest;
  images: DocImage[];
  redirects?: RedirectMap;
  /**
   * The version's `docs/experiments.json`, when the ref has one: every
   * experiment that version of Coder knows about. Absent for refs that predate
   * the generated file; the sync then skips flag validation with a warning.
   */
  experiments?: Experiment[];
  /**
   * Manifest defects skipped by a lenient `parseManifest`. Absent when the
   * manifest parsed cleanly.
   */
  manifestIssues?: ManifestIssue[];
  /**
   * When each file in `files` last changed, as an ISO 8601 date with offset,
   * keyed by `DocFile.path`. A file with no entry has no known date; absent
   * when the provider was not asked for dates or has no history.
   */
  lastModified?: ReadonlyMap<string, string>;
  /**
   * The version's API document (coder/coder's Swagger document), parsed, read
   * from the same checkout as the docs. Absent when the provider was not asked
   * for one or the version has none.
   */
  apiDocument?: unknown;
  /**
   * The commits that changed the API document on the checked-out line, for
   * dating the pages generated from it. Absent when the provider was not asked
   * for dates or has no history.
   */
  apiDocumentHistory?: ApiDocumentHistory;
}

/** One commit that changed the API document. */
export interface ApiDocumentRevision {
  commit: string;
  /** The committer date, as an ISO 8601 date with offset. */
  date: string;
  /** The document's blob after the commit, or `undefined` when the commit deleted it. */
  blob?: string;
}

/** The API document's history on one line, first parent only, newest commit first. */
export interface ApiDocumentHistory {
  revisions: ApiDocumentRevision[];
  /**
   * Whether the oldest revision's parent is known to have no document (it
   * added the file). False when the list stops at a shallow boundary, whose
   * parent is unknown.
   */
  complete: boolean;
  /** Each blob's text, in order; fetches the missing ones from the remote in one batch. */
  read(blobs: readonly string[]): Promise<string[]>;
}
