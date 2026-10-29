// Type-only imports, so client code can use this subpath without zod.
import type { Manifest } from "./items.js";

export const LINE_ID_PATTERN = /^\d+\.\d+$/;
export const TAG_ID_PATTERN = /^\d+\.\d+\.\d+$/;
export const DEV_ID = "main";
export const VERSION_SIGIL = "@";

/**
 * A manifest entry's storage layout: objects under `versionSegment(id)`. Missing means `@<id>`.
 * The root-served mainline also counts as canonical even though its objects sit at the root,
 * so the field names the layout an entry was built with, not a guaranteed object path.
 */
export const CANONICAL_LAYOUT = "canonical";
export type StorageLayout = typeof CANONICAL_LAYOUT;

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

/** Whether a first segment is in version position: any `@` segment, or a `v<major>.<minor>` one. */
export function isVersionShapedSegment(segment: string): boolean {
  return segment.startsWith(VERSION_SIGIL) || isLineSegment(segment);
}

export type SupportStatus = "supported" | "development" | "unsupported";

/** Every support status, in the order the version switcher groups them. */
export const SUPPORT_STATUSES: readonly SupportStatus[] = [
  "development",
  "supported",
  "unsupported",
];

export function isSupportStatus(value: unknown): value is SupportStatus {
  return SUPPORT_STATUSES.some((status) => status === value);
}

function numericParts(id: string): number[] {
  return id.split(".").map((part) => Number.parseInt(part, 10));
}

/**
 * Newest first: 2.37 before 2.36, 2.36.10 before 2.36.4, 10.0 before 2.37.
 * Line and tag ids only: a non-numeric id such as `main` parses to `NaN`,
 * which leaves `Array#sort` order undefined rather than throwing.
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

function isVersionId(id: string): boolean {
  return LINE_ID_PATTERN.test(id) || TAG_ID_PATTERN.test(id) || id === DEV_ID;
}

export function versionKind(id: string): VersionKind {
  if (LINE_ID_PATTERN.test(id)) return "line";
  if (TAG_ID_PATTERN.test(id)) return "tag";
  if (id === DEV_ID) return "dev";
  throw new Error(`not a version id: ${JSON.stringify(id)}`);
}

const minorParts = (id: string): [number, number] => {
  const [major, minor] = id.split(".").map(Number);
  return [major ?? 0, minor ?? 0];
};

/** Whether a version is on the `floor` line or a newer one: a line or tag by its minor line, and main as the newest. */
export function isLineAtLeast(id: string, floor: string): boolean {
  if (!LINE_ID_PATTERN.test(floor)) throw new Error(`not a line id: ${JSON.stringify(floor)}`);
  if (versionKind(id) === "dev") return true;
  const [major, minor] = minorParts(id);
  const [floorMajor, floorMinor] = minorParts(floor);
  return major > floorMajor || (major === floorMajor && minor >= floorMinor);
}

/** The canonical first segment: `v2.38` for a line, `@v2.38.1` for a tag, `@main` for main. */
export function versionSegment(id: string): string {
  const kind = versionKind(id);
  if (kind === "line") return `v${id}`;
  if (kind === "tag") return `${VERSION_SIGIL}v${id}`;
  return `${VERSION_SIGIL}${id}`;
}

/**
 * A docs build's URL prefix: the canonical segment for a version id, and
 * `@<id>` for any other build id (a branch preview, whose id may hold a slash).
 */
export function versionUrlPrefix(id: string): string {
  return isVersionId(id) ? versionSegment(id) : `${VERSION_SIGIL}${id}`;
}

/** The segment an entry's archive objects are stored under, by the layout it records. */
export function storedVersionSegment(id: string, layout?: StorageLayout): string {
  if (layout === CANONICAL_LAYOUT) return versionSegment(id);
  versionKind(id);
  return `${VERSION_SIGIL}${id}`;
}

/**
 * Whether beta's old `@<id>` forms still serve: while any entry has no
 * recorded layout, since its pages still link to them.
 */
export function oldFormsServed(manifest: Manifest): boolean {
  const entries = [...manifest.lines.values(), ...manifest.tags.values(), manifest.dev];
  return entries.some((entry) => entry !== undefined && entry.layout !== CANONICAL_LAYOUT);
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
  else if (segment === `${VERSION_SIGIL}${DEV_ID}`)
    parsed = { version: { kind: "dev", id: DEV_ID }, canonical: true };
  else if (beta) parsed = { version: { kind: versionKind(beta), id: beta }, canonical: false };
  return parsed && known(manifest, parsed.version) ? parsed : null;
}

/** Whether a decoded first segment names version `id`, in its canonical or beta's old `@<id>` form. */
export function segmentNamesVersion(segment: string, id: string): boolean {
  return segment === versionSegment(id) || segment === `${VERSION_SIGIL}${id}`;
}

const CLASSIC_LINE_SEGMENT = /^@v(\d+\.\d+)$/;
const CLASSIC_RELEASE_SEGMENT = /^@release%2[Ff](\d+\.\d+)$/;
const CLASSIC_RELEASE_BRANCH = "@release";

export interface ClassicVersionPrefix {
  /** The line the prefix names. */
  id: string;
  /** How many path segments the prefix spans: two for `@release/<line>`, else one. */
  length: number;
}

/**
 * The line a classic-only version prefix names, read from raw (undecoded) path
 * segments: `@v<line>`, `@release%2F<line>`, or `@release` then `<line>`.
 * Null when the segments are no such prefix or the manifest lacks the line.
 */
export function parseClassicVersionPrefix(
  segments: readonly string[],
  manifest: Manifest,
): ClassicVersionPrefix | null {
  const [first = "", second = ""] = segments;
  const single = (CLASSIC_LINE_SEGMENT.exec(first) ?? CLASSIC_RELEASE_SEGMENT.exec(first))?.[1];
  if (single) return knownLine({ id: single, length: 1 }, manifest);
  if (first === CLASSIC_RELEASE_BRANCH && LINE_ID_PATTERN.test(second)) {
    return knownLine({ id: second, length: 2 }, manifest);
  }
  return null;
}

function knownLine(prefix: ClassicVersionPrefix, manifest: Manifest): ClassicVersionPrefix | null {
  return manifest.lines.has(prefix.id) ? prefix : null;
}
