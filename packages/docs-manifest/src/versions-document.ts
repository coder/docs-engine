import type { DocVersion } from "@coder/docs-config";
import { type Manifest, type SupportLevel, type SupportMatrix, supportLevels } from "./items.js";

export type SupportStatus = "supported" | "development" | "unsupported";

export interface LineEntry {
  id: string;
  label: string;
  ref: string;
  /** Present only for lines in the support matrix. */
  channel?: SupportLevel;
  support: SupportStatus;
  /** Highest patch number among the line's published tags; null when none. */
  hotfixes: number | null;
  /** Published tag ids, newest first. */
  tags: string[];
  /** True for the line served at the site root. */
  root: boolean;
}

export interface TagEntry {
  id: string;
  line: string;
  ref: string;
  releasedAt?: string;
  releaseUrl?: string;
  publishedAt: string;
}

/** The beta banner switch as published; `message` is null when the item has none. */
export interface BannerEntry {
  enabled: boolean;
  legacyBase: string;
  betaBase: string;
  message: string | null;
}

/**
 * The public `/versions.json` document. `schemaVersion` 1 is additive-only:
 * a picker built into a tag this year reads this file for years, so fields are
 * added, never removed or renamed. Deployment URLs are deliberately absent.
 */
export interface VersionsDocument {
  schemaVersion: 1;
  generatedAt: string;
  mainline: string | null;
  lines: LineEntry[];
  development: { id: string; label: string; ref: string } | null;
  tags: TagEntry[];
  /** Present since the banner item was introduced; null when the item is unwritten. */
  banner: BannerEntry | null;
}

function numericParts(id: string): number[] {
  return id.split(".").map((part) => Number.parseInt(part, 10));
}

/**
 * Newest first: 2.37 before 2.36, 2.36.10 before 2.36.4, 10.0 before 2.37.
 * Non-numeric ids are not supported: callers must pass line or tag ids only
 * (`X.Y` or `X.Y.Z`), never `"main"` or any other non-numeric id, since
 * `numericParts` turns an unparsable segment into `NaN` and a `NaN` result
 * makes `Array#sort` order undefined rather than throwing.
 */
export function compareVersionIdsDesc(a: string, b: string): number {
  const left = numericParts(a);
  const right = numericParts(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (right[i] ?? -1) - (left[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

function patchNumber(tagId: string): number {
  return numericParts(tagId)[2] ?? 0;
}

export function assembleVersionsDocument(manifest: Manifest, generatedAt: Date): VersionsDocument {
  const tagsByLine = new Map<string, string[]>();
  for (const tag of manifest.tags.values()) {
    const list = tagsByLine.get(tag.line) ?? [];
    list.push(tag.id);
    tagsByLine.set(tag.line, list);
  }
  for (const list of tagsByLine.values()) list.sort(compareVersionIdsDesc);

  const lines: LineEntry[] = [...manifest.lines.values()]
    .toSorted((a, b) => compareVersionIdsDesc(a.id, b.id))
    .map((line) => {
      const tags = tagsByLine.get(line.id) ?? [];
      const channel = manifest.support[line.id];
      const support: SupportStatus = channel
        ? "supported"
        : tags.length === 0
          ? "development"
          : "unsupported";
      const entry: LineEntry = {
        id: line.id,
        label: line.label,
        ref: line.ref,
        support,
        hotfixes: tags.length === 0 ? null : Math.max(...tags.map(patchNumber)),
        tags,
        root: line.id === manifest.mainline,
      };
      if (channel) entry.channel = channel;
      return entry;
    });

  const tags: TagEntry[] = [...manifest.tags.values()]
    .toSorted((a, b) => compareVersionIdsDesc(a.id, b.id))
    .map((tag) => {
      const entry: TagEntry = {
        id: tag.id,
        line: tag.line,
        ref: tag.ref,
        publishedAt: tag.publishedAt,
      };
      if (tag.releasedAt) entry.releasedAt = tag.releasedAt;
      if (tag.releaseUrl) entry.releaseUrl = tag.releaseUrl;
      return entry;
    });

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    mainline: manifest.mainline ?? null,
    lines,
    development: manifest.dev
      ? { id: manifest.dev.id, label: "main", ref: manifest.dev.ref }
      : null,
    tags,
    banner: manifest.banner
      ? {
          enabled: manifest.banner.enabled,
          legacyBase: manifest.banner.legacyBase,
          betaBase: manifest.banner.betaBase,
          message: manifest.banner.message ?? null,
        }
      : null,
  };
}

/**
 * The support matrix the publisher writes as the `support` item, derived from
 * the same version config the stitched site uses today: every version whose
 * channel is a support level contributes one entry; `development` and
 * channel-less versions do not.
 */
export function deriveSupportMatrix(versions: DocVersion[]): SupportMatrix {
  const matrix: SupportMatrix = {};
  for (const version of versions) {
    if (version.channel && (supportLevels as readonly string[]).includes(version.channel)) {
      matrix[version.id] = version.channel as SupportLevel;
    }
  }
  return matrix;
}
