import { z } from "zod";

/**
 * Global Config keys may contain only alphanumerics, `_`, and `-` (up to 256
 * characters), so version ids are encoded with hyphens: `line_2-37`,
 * `tag_2-36-4`. The item's own `id` field is authoritative; the key only has
 * to be unique and legal.
 */
export const MANIFEST_KEY_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

const LINE_ID = /^\d+\.\d+$/;
const TAG_ID = /^\d+\.\d+\.\d+$/;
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
 * Where a version is served from: an https origin (a Vercel deployment) or an
 * origin plus the immutable archive prefix (`https://<store>/versions/2.36/<sha>`).
 * No trailing slash, query, fragment, or empty path segment, so the router can
 * append the request path directly.
 */
const deploymentUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return (
    url.search === "" && url.hash === "" && !value.endsWith("/") && !url.pathname.includes("//")
  );
}, "deployment must be an https origin, optionally with a path prefix, and no trailing slash");

const engineSha = z.string().regex(SHA).optional();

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
});

export const tagItemSchema = z.looseObject({
  id: z.string().regex(TAG_ID),
  line: z.string().regex(LINE_ID),
  ref: z.string().min(1),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  releasedAt: z.iso.datetime().optional(),
  releaseUrl: z.url({ protocol: /^https$/ }).optional(),
  engine: engineSha,
});

export const devItemSchema = z.looseObject({
  id: z.literal("main"),
  ref: z.literal("main"),
  sha: z.string().regex(SHA),
  deployment: deploymentUrl,
  publishedAt: z.iso.datetime(),
  engine: engineSha,
});

export const supportLevels = ["mainline", "stable", "security", "esr"] as const;
export type SupportLevel = (typeof supportLevels)[number];
export const supportMatrixSchema = z.record(z.string().regex(LINE_ID), z.enum(supportLevels));
export const mainlineSchema = z.string().regex(LINE_ID);

// A base is an https URL with a path and nothing after it, so a page path can
// be appended directly: `${legacyBase}/v2.36/install`.
const bannerBase = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return url.search === "" && url.hash === "" && !value.endsWith("/") && url.pathname.length > 1;
}, "base must be an https URL with a path, and no trailing slash, query, or fragment");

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

/**
 * Turn the raw item map a Global Config store returns into a typed manifest.
 * Unknown keys are ignored so the store can grow; a known key whose value does
 * not match its schema, or whose embedded id disagrees with the key, fails
 * loudly rather than silently dropping a version.
 */
export function parseManifestItems(items: Record<string, unknown>): Manifest {
  const manifest = emptyManifest();
  for (const [key, value] of Object.entries(items)) {
    if (key.startsWith(LINE_KEY_PREFIX)) {
      const item = parseOrThrow(lineItemSchema, value, key);
      if (lineKey(item.id) !== key)
        throw new ManifestParseError(`item ${key} carries id ${item.id}`);
      manifest.lines.set(item.id, item);
    } else if (key.startsWith(TAG_KEY_PREFIX)) {
      const item = parseOrThrow(tagItemSchema, value, key);
      if (tagKey(item.id) !== key)
        throw new ManifestParseError(`item ${key} carries id ${item.id}`);
      manifest.tags.set(item.id, item);
    } else if (key === DEV_KEY) {
      manifest.dev = parseOrThrow(devItemSchema, value, key);
    } else if (key === MAINLINE_KEY) {
      manifest.mainline = parseOrThrow(mainlineSchema, value, key);
    } else if (key === SUPPORT_KEY) {
      manifest.support = parseOrThrow(supportMatrixSchema, value, key);
    } else if (key === BANNER_KEY) {
      manifest.banner = parseOrThrow(bannerItemSchema, value, key);
    }
  }
  return manifest;
}
