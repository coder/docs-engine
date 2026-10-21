import { z } from "zod";
import {
  CANONICAL_LAYOUT,
  LINE_ID_PATTERN as LINE_ID,
  TAG_ID_PATTERN as TAG_ID,
} from "./version-segment.js";

/**
 * Global Config keys may contain only alphanumerics, `_`, and `-` (up to 256
 * characters), so version ids are encoded with hyphens: `line_2-37`,
 * `tag_2-36-4`. The item's own `id` field is authoritative; the key only has
 * to be unique and legal.
 */
export const MANIFEST_KEY_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

const SHA = /^[0-9a-f]{40}$/;

export const LINE_KEY_PREFIX = "line_";
export const TAG_KEY_PREFIX = "tag_";
export const DEV_KEY = "dev_main";
export const MAINLINE_KEY = "mainline";
export const SUPPORT_KEY = "support";
export const BANNER_KEY = "banner";

export class ManifestParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManifestParseError";
  }
}

export function lineKey(id: string): string {
  if (!LINE_ID.test(id)) throw new ManifestParseError(`not a line id (X.Y): ${JSON.stringify(id)}`);
  return `${LINE_KEY_PREFIX}${id.replaceAll(".", "-")}`;
}

export function tagKey(id: string): string {
  if (!TAG_ID.test(id)) throw new ManifestParseError(`not a tag id (X.Y.Z): ${JSON.stringify(id)}`);
  return `${TAG_KEY_PREFIX}${id.replaceAll(".", "-")}`;
}

/**
 * Where a version is served from: a Blob store origin plus the immutable archive
 * prefix (`https://<store>/versions/2.36/<sha>`). Any other https origin still
 * parses, so an old item stays readable; the router treats it as unpublished.
 * No trailing slash, query, fragment, or empty path segment, so the router can
 * append the request path directly.
 */
const deploymentUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return (
    url.search === "" && url.hash === "" && !value.endsWith("/") && !url.pathname.includes("//")
  );
}, "deployment must be an https origin, optionally with a path prefix, and no trailing slash");

/** Whether a URL's authority is exactly `host`: no userinfo, no port, no look-alike suffix. */
function isPlainHost(value: string, host: string): boolean {
  const url = new URL(value);
  return url.host === host && url.username === "" && url.password === "";
}

const engineSha = z.string().regex(SHA).optional();
const layout = z.literal(CANONICAL_LAYOUT).optional();

// Items are loose objects: the schema is additive-only, and a router built this
// year must keep reading items written by a publisher that has since learned
// new fields.
export const lineItemSchema = z.looseObject({
  id: z.string().regex(LINE_ID),
  label: z.string().min(1),
  ref: z.string().min(1),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  engine: engineSha,
  layout,
});

export const tagItemSchema = z.looseObject({
  id: z.string().regex(TAG_ID),
  line: z.string().regex(LINE_ID),
  ref: z.string().min(1),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  releasedAt: z.iso.datetime().optional(),
  releaseUrl: z
    .url({ protocol: /^https$/ })
    .refine((value) => isPlainHost(value, "github.com"), "releaseUrl must be on github.com")
    .optional(),
  engine: engineSha,
  layout,
});

export const devItemSchema = z.looseObject({
  id: z.literal("main"),
  ref: z.literal("main"),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  engine: engineSha,
  layout,
});

export const supportLevels = ["mainline", "stable", "security", "esr"] as const;
export type SupportLevel = (typeof supportLevels)[number];
export const supportMatrixSchema = z.record(z.string().regex(LINE_ID), z.enum(supportLevels));
export const mainlineSchema = z.string().regex(LINE_ID);

// A base is an https URL with a path and nothing after it, so a page path can
// be appended directly: `${legacyBase}/v2.36/install`.
//
// The first three checks read the raw string rather than the parsed URL, because
// `new URL` hides exactly the shapes that break that concatenation: it trims
// surrounding whitespace (which the client-side guard then rejects, so the
// banner would never render), and it reports an empty `search`/`hash` for a
// bare trailing `?` or `#` (which would swallow the appended page path). An
// empty segment (`//`) anywhere after the scheme is rejected for the same
// reason the deployment URLs reject it: the appended path must resolve.
// Deliberately not `z.url()`: that normalises its output (trimming whitespace
// away), and the value served to the client must be the value written, so this
// schema and `isSafeLegacyBase` in @coder/docs-ui judge the same string.
const bannerBase = z.string().refine((value) => {
  if (value !== value.trim()) return false;
  if (value.includes("?") || value.includes("#")) return false;
  if (value.includes("//", value.indexOf("://") + 3)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    isPlainHost(value, "coder.com") &&
    url.search === "" &&
    url.hash === "" &&
    !value.endsWith("/") &&
    url.pathname.length > 1
  );
}, "base must be an https://coder.com URL with a path, and no surrounding whitespace, trailing slash, empty segment, query, or fragment");

/**
 * The beta banner switch. Runtime-fed on purpose: frozen tag builds cannot be
 * rebuilt to remove a banner, so its existence, text, and targets live here
 * and reach every page through /versions.json.
 */
export const bannerItemSchema = z.looseObject({
  enabled: z.boolean(),
  legacyBase: bannerBase,
  betaBase: bannerBase,
  message: z.string().min(1).max(200).optional(),
});
export type BannerItem = z.infer<typeof bannerItemSchema>;

/**
 * Strict banner validation, for producers. `parseManifestItems` deliberately
 * drops a malformed banner instead of throwing (see below); every write path
 * calls this instead, so a bad value fails where an operator can see it rather
 * than disappearing silently after the PATCH.
 */
export function parseBannerItem(value: unknown): BannerItem {
  return parseOrThrow(bannerItemSchema, value, BANNER_KEY);
}

export type LineItem = z.infer<typeof lineItemSchema>;
export type TagItem = z.infer<typeof tagItemSchema>;
export type DevItem = z.infer<typeof devItemSchema>;
export type SupportMatrix = z.infer<typeof supportMatrixSchema>;

export interface Manifest {
  /** Release lines by id, in the order the store returned them. */
  lines: Map<string, LineItem>;
  /** Frozen tags by id. */
  tags: Map<string, TagItem>;
  /** The `main` development section, when published. */
  dev: DevItem | undefined;
  /** The line served at the root, when set. */
  mainline: string | undefined;
  /** The support matrix; empty when not yet written. */
  support: SupportMatrix;
  /** The beta banner switch; undefined until written. */
  banner: BannerItem | undefined;
}

export function emptyManifest(): Manifest {
  return {
    lines: new Map(),
    tags: new Map(),
    dev: undefined,
    mainline: undefined,
    support: {},
    banner: undefined,
  };
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, key: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ManifestParseError(`item ${key}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export interface ParseManifestItemsOptions {
  /**
   * Readers pass this to skip a malformed item and keep the rest; without it
   * the first malformed item throws, which is what writers and publishers want.
   */
  onInvalidItem?: (key: string, error: unknown) => void;
}

/**
 * Turn the raw item map a Global Config store returns into a typed manifest.
 * Unknown keys are ignored so the store can grow; a known key whose value does
 * not match its schema, or whose embedded id disagrees with the key, fails
 * loudly rather than silently dropping a version. The one exception is
 * `banner`: it is cosmetic and can drop nothing, so a malformed value leaves
 * `manifest.banner` undefined instead of failing the parse.
 */
export function parseManifestItems(
  items: Record<string, unknown>,
  options: ParseManifestItemsOptions = {},
): Manifest {
  const manifest = emptyManifest();
  for (const [key, value] of Object.entries(items)) {
    try {
      applyItem(manifest, key, value);
    } catch (error) {
      if (!options.onInvalidItem) throw error;
      options.onInvalidItem(key, error);
    }
  }
  return manifest;
}

function applyItem(manifest: Manifest, key: string, value: unknown): void {
  if (key.startsWith(LINE_KEY_PREFIX)) {
    const item = parseOrThrow(lineItemSchema, value, key);
    if (lineKey(item.id) !== key) throw new ManifestParseError(`item ${key} carries id ${item.id}`);
    manifest.lines.set(item.id, item);
  } else if (key.startsWith(TAG_KEY_PREFIX)) {
    const item = parseOrThrow(tagItemSchema, value, key);
    if (tagKey(item.id) !== key) throw new ManifestParseError(`item ${key} carries id ${item.id}`);
    manifest.tags.set(item.id, item);
  } else if (key === DEV_KEY) {
    manifest.dev = parseOrThrow(devItemSchema, value, key);
  } else if (key === MAINLINE_KEY) {
    manifest.mainline = parseOrThrow(mainlineSchema, value, key);
  } else if (key === SUPPORT_KEY) {
    manifest.support = parseOrThrow(supportMatrixSchema, value, key);
  } else if (key === BANNER_KEY) {
    // Tolerated, not thrown: a reader with no prior snapshot rethrows a parse
    // failure and the router turns that into a 503 for every documentation
    // path, so a mistyped cosmetic switch must not be able to take the site
    // down. Hidden is the banner's only failure mode. Writers stay strict
    // through `parseBannerItem`, so the typo is caught where it is made.
    const banner = bannerItemSchema.safeParse(value);
    manifest.banner = banner.success ? banner.data : undefined;
  }
}
