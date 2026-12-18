import { z } from "zod";
import { isPlainHost, isSafeBannerBase, isSafeFeedbackPath } from "./safe-urls.js";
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
export const FEEDBACK_KEY = "feedback";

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
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.search === "" && url.hash === "" && !value.endsWith("/") && !url.pathname.includes("//")
  );
}, "deployment must be an https origin, optionally with a path prefix, and no trailing slash");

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

// Deliberately not `z.url()`: that normalises its output, and the value served
// to the client must be the value written.
const bannerBase = z
  .string()
  .refine(
    isSafeBannerBase,
    "base must be an https://coder.com URL with a path, and no surrounding whitespace, trailing slash, empty segment, query, or fragment",
  );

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

/** The reader feedback switch: `muted` holds page keys like `/v2.36/admin/users/`. */
export const feedbackItemSchema = z.looseObject({
  enabled: z.boolean(),
  muted: z.array(
    z
      .string()
      .refine(
        isSafeFeedbackPath,
        "muted entries are page paths with a leading slash, at most 512 characters, and no empty, dot or escaped segment",
      ),
  ),
  message: z.string().min(1).max(200).optional(),
});
export type FeedbackItem = z.infer<typeof feedbackItemSchema>;

/** Strict feedback validation, for producers; the reader treats a malformed item as unset. */
export function parseFeedbackItem(value: unknown): FeedbackItem {
  return parseOrThrow(feedbackItemSchema, value, FEEDBACK_KEY);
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
  /** The reader feedback switch; undefined until written or when malformed. */
  feedback: FeedbackItem | undefined;
  /** Keys a reader dropped as malformed with no last good value to keep; empty from a strict parse. */
  degraded: Set<string>;
}

export function emptyManifest(): Manifest {
  return {
    lines: new Map(),
    tags: new Map(),
    dev: undefined,
    mainline: undefined,
    support: {},
    banner: undefined,
    feedback: undefined,
    degraded: new Set(),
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
   * Readers pass this to report a malformed item and carry on; without it the
   * first malformed item throws, which is what writers and publishers want.
   */
  onInvalidItem?: (key: string, error: unknown) => void;
  /** The last good manifest: a malformed item keeps its value from here, and is dropped only when this has none. */
  previous?: Manifest;
}

/**
 * Turn the raw item map a Global Config store returns into a typed manifest.
 * Unknown keys are ignored so the store can grow. By default a known key whose
 * value does not match its schema, or whose embedded id disagrees with the key,
 * fails loudly. With `onInvalidItem` (readers) it is reported instead and keeps
 * its value from `previous`, or is dropped when there is none; the parse still
 * throws if that leaves the mainline, or the line it names, unservable, so the
 * root is never routed to a line that is not there. `banner` is always
 * tolerated: it is cosmetic, so a malformed value leaves it undefined.
 */
export function parseManifestItems(
  items: Record<string, unknown>,
  options: ParseManifestItemsOptions = {},
): Manifest {
  const manifest = emptyManifest();
  const dropped = manifest.degraded;
  for (const [key, value] of Object.entries(items)) {
    try {
      applyItem(manifest, key, value);
    } catch (error) {
      if (!options.onInvalidItem) throw error;
      options.onInvalidItem(key, error);
      if (!options.previous || !keepPrevious(manifest, options.previous, key)) dropped.add(key);
    }
  }
  if (dropped.has(MAINLINE_KEY) || (manifest.mainline && dropped.has(lineKey(manifest.mainline)))) {
    throw new ManifestParseError(
      "the mainline or its line is malformed and there is no last good value to serve",
    );
  }
  return manifest;
}

/** Copy `key`'s value from `previous` into `manifest`; false when `previous` has none. */
function keepPrevious(manifest: Manifest, previous: Manifest, key: string): boolean {
  if (key.startsWith(LINE_KEY_PREFIX)) {
    const item = [...previous.lines.values()].find((line) => lineKey(line.id) === key);
    if (item) manifest.lines.set(item.id, item);
    return item !== undefined;
  }
  if (key.startsWith(TAG_KEY_PREFIX)) {
    const item = [...previous.tags.values()].find((tag) => tagKey(tag.id) === key);
    if (item) manifest.tags.set(item.id, item);
    return item !== undefined;
  }
  if (key === DEV_KEY) {
    manifest.dev = previous.dev;
    return previous.dev !== undefined;
  }
  if (key === MAINLINE_KEY) {
    manifest.mainline = previous.mainline;
    return previous.mainline !== undefined;
  }
  if (key === SUPPORT_KEY) {
    manifest.support = previous.support;
    return true;
  }
  return false;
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
  } else if (key === FEEDBACK_KEY) {
    // Tolerated like the banner: a typo hides the row instead of 503ing the site.
    const feedback = feedbackItemSchema.safeParse(value);
    manifest.feedback = feedback.success ? feedback.data : undefined;
  }
}
