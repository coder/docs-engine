// Type-only imports, so client code can use this subpath without zod.
import type { Manifest } from "./items.js";

export const LINE_ID_PATTERN = /^\d+\.\d+$/;
export const TAG_ID_PATTERN = /^\d+\.\d+\.\d+$/;
export const DEV_ID = "main";

export type VersionKind = "line" | "tag" | "dev";

export interface VersionRef {
  kind: VersionKind;
  id: string;
}

export interface ParsedVersionSegment {
  version: VersionRef;
  /** False for beta's old `@<id>` forms, which still serve until pages are rebuilt. */
  canonical: boolean;
}

const LINE_SEGMENT = /^v(\d+\.\d+)$/;
const TAG_SEGMENT = /^@v(\d+\.\d+\.\d+)$/;
const BETA_SEGMENT = /^@(\d+\.\d+(?:\.\d+)?)$/;

/** Whether a segment has a line's `v<major>.<minor>` shape, known to the manifest or not. */
export function isLineSegment(segment: string): boolean {
  return LINE_SEGMENT.test(segment);
}

export function versionKind(id: string): VersionKind {
  if (LINE_ID_PATTERN.test(id)) return "line";
  if (TAG_ID_PATTERN.test(id)) return "tag";
  if (id === DEV_ID) return "dev";
  throw new Error(`not a version id: ${JSON.stringify(id)}`);
}

/** The canonical first segment: `v2.38` for a line, `@v2.38.1` for a tag, `@main` for main. */
export function versionSegment(id: string): string {
  const kind = versionKind(id);
  if (kind === "line") return `v${id}`;
  if (kind === "tag") return `@v${id}`;
  return `@${id}`;
}

/** The segment a version's archive objects are stored under today: `@<id>`. */
export function storedVersionSegment(id: string): string {
  versionKind(id);
  return `@${id}`;
}

function known(manifest: Manifest, version: VersionRef): boolean {
  if (version.kind === "line") return manifest.lines.has(version.id);
  if (version.kind === "tag") return manifest.tags.has(version.id);
  return manifest.dev?.id === version.id;
}

/**
 * The version a decoded first segment names, or null when it names none the
 * manifest carries. The canonical forms and beta's old `@<id>` forms are
 * recognised; anything else, the classic site's `@v<line>` and
 * `@release/<line>` included, is not a version.
 */
export function parseVersionSegment(
  segment: string,
  manifest: Manifest,
): ParsedVersionSegment | null {
  const [, line] = LINE_SEGMENT.exec(segment) ?? [];
  const [, tag] = TAG_SEGMENT.exec(segment) ?? [];
  const [, beta] = BETA_SEGMENT.exec(segment) ?? [];
  let parsed: ParsedVersionSegment | null = null;
  if (line) parsed = { version: { kind: "line", id: line }, canonical: true };
  else if (tag) parsed = { version: { kind: "tag", id: tag }, canonical: true };
  else if (segment === `@${DEV_ID}`)
    parsed = { version: { kind: "dev", id: DEV_ID }, canonical: true };
  else if (beta) parsed = { version: { kind: versionKind(beta), id: beta }, canonical: false };
  return parsed && known(manifest, parsed.version) ? parsed : null;
}
