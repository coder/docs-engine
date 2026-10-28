"use client";

import {
  DEV_ID,
  LINE_ID_PATTERN,
  type SupportStatus,
  TAG_ID_PATTERN,
  compareVersionIdsDesc,
  isSupportStatus,
  versionSegment,
} from "@coder/docs-manifest/version-segment";
import { VersionSwitcher, type VersionSwitcherOption } from "./version-switcher.js";
import { useVersionsDocument, type VersionsDocumentShape } from "./versions-document-client.js";

/**
 * The parts of a `/versions.json` line the switcher reads. The document is
 * additive, so a line carries more (ref, support, hotfixes, tags) that is
 * ignored here; a line missing any of these fields, or whose id is not a
 * version id, is skipped, never an error.
 */
export interface VersionsDocumentLine {
  id: string;
  label: string;
  /** Whether this line serves at the site root, unprefixed. */
  root: boolean;
  channel?: string;
  /** A `SupportStatus`; older documents omit it, and any other value is ignored. */
  support?: unknown;
}

/** The development ref (`main`) the document publishes beside its lines. */
export interface VersionsDocumentDevelopment {
  id: string;
  label: string;
}

/** A published tag, named so a tag build can find the line it belongs to. */
interface VersionsDocumentTag {
  id: string;
  line: string;
  label?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isLine(value: unknown): value is VersionsDocumentLine {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    LINE_ID_PATTERN.test(value.id) &&
    typeof value.label === "string" &&
    typeof value.root === "boolean" &&
    (value.channel === undefined || typeof value.channel === "string")
  );
}

function isDevelopment(value: unknown): value is VersionsDocumentDevelopment {
  return isRecord(value) && value.id === DEV_ID && typeof value.label === "string";
}

function isTag(value: unknown): value is VersionsDocumentTag {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    TAG_ID_PATTERN.test(value.id) &&
    typeof value.line === "string" &&
    (value.label === undefined || typeof value.label === "string")
  );
}

/**
 * The switcher's own href for a version prefix and page slug: `basePath`,
 * the version's `versionSegment` (none for the root line), then the slug, joined with
 * single slashes. The same shape `versionHref` in `@coder/docs-next` builds
 * for a build-time option, so a runtime option is indistinguishable from one.
 */
export function runtimeVersionHref(prefix: string[], slug: string[], basePath = ""): string {
  const base = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  return `${base}/${[...prefix, ...slug].join("/")}`;
}

/**
 * Switcher options from the router's `/versions.json`: every published line
 * in document order with its tags nested newest first, then the development
 * ref, each linking to the same page slug in that version. The build's own
 * `current` option stands in for its version's entry, so a tag build keeps
 * its own label (`v2.36.4`) and href while the list around it comes from the
 * document.
 *
 * Returns null, and the caller keeps the build's options, when the document
 * lists no usable line or does not describe the version being viewed (an
 * unpublished preview, a line the reconciler has since retired): a list that
 * cannot mark where the reader is would be worse than the one-entry list.
 *
 * A per-version build cannot know whether the target version has this page,
 * so every option carries the current slug and a renamed page lands on the
 * target's not-found page; the build-time switcher resolves that from the
 * sync's slug manifest, which a runtime option has no access to.
 */
export function versionSwitcherOptionsFromDocument(
  document: VersionsDocumentShape,
  currentVersionId: string,
  slug: string[],
  own: VersionSwitcherOption | undefined,
  basePath = "",
): VersionSwitcherOption[] | null {
  const lines = document.lines.filter(isLine);
  if (lines.length === 0) return null;
  const development = isDevelopment(document.development) ? document.development : null;
  const tags = Array.isArray(document.tags) ? document.tags.filter(isTag) : [];

  const entry = (
    id: string,
    label: string,
    prefix: string[],
    channel: string | undefined,
    support?: SupportStatus,
  ): VersionSwitcherOption => {
    const fromDocument = (): VersionSwitcherOption => {
      const option: VersionSwitcherOption = {
        id,
        label,
        href: runtimeVersionHref(prefix, slug, basePath),
        current: id === currentVersionId,
      };
      if (channel) option.channel = channel;
      return option;
    };
    const option = id === currentVersionId && own ? { ...own, current: true } : fromDocument();
    if (support) option.support = support;
    return option;
  };

  const options = lines.map((line) => {
    const option = entry(
      line.id,
      line.label,
      line.root ? [] : [versionSegment(line.id)],
      line.channel,
      isSupportStatus(line.support) ? line.support : undefined,
    );
    const lineTags = tags
      .filter((tag) => tag.line === line.id)
      .sort((a, b) => compareVersionIdsDesc(a.id, b.id))
      .map((tag) => entry(tag.id, tag.label ?? `v${tag.id}`, [versionSegment(tag.id)], undefined));
    if (lineTags.length > 0) option.tags = lineTags;
    return option;
  });
  if (development) {
    options.push(
      entry(
        development.id,
        development.label,
        [versionSegment(development.id)],
        "development",
        "development",
      ),
    );
  }
  const placed = options.some(
    (option) => option.current || option.tags?.some((tag) => tag.current),
  );
  return placed ? options : null;
}

/**
 * The version switcher fed at runtime from the router's `/versions.json`,
 * for builds that know only their own version (each per-version archive is
 * one build, so its build-time list has one entry). Renders the build's
 * `options` first and while the document loads, then the document's list
 * once it answers; on any failure the build's options stay. The document
 * is fetched once per page and shared with the beta banner.
 */
export function RuntimeVersionSwitcher({
  options,
  versionsUrl,
  currentVersionId,
  slug,
  basePath,
  className,
  fetchImpl,
}: {
  /** The build-time options: the fallback, and the source of the current entry. */
  options: VersionSwitcherOption[];
  versionsUrl: string;
  currentVersionId: string;
  slug: string[];
  basePath?: string;
  className?: string;
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
}) {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  const own = options.find((option) => option.current);
  const runtime =
    state.status === "ready"
      ? versionSwitcherOptionsFromDocument(state.document, currentVersionId, slug, own, basePath)
      : null;
  return <VersionSwitcher options={runtime ?? options} className={className} />;
}
