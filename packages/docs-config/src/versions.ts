import { z } from "zod";
import type { DocSource } from "./content.js";
import { type ManifestMode, manifestModes } from "./manifest.js";

/**
 * The support line a version belongs to, surfaced as a badge in the version
 * switcher (for example `stable`, `security`, `esr`). It is a display tag only:
 * it does not affect routing or which version is `latest`.
 */
export const docChannels = ["mainline", "stable", "security", "esr", "development"] as const;

export type DocChannel = (typeof docChannels)[number];

/**
 * Per-version pipeline switches. Every field is optional and falls back to
 * the default policy in `resolveVersionPipeline`: `strict` makes content
 * defects fail the sync, `manifest` picks the `parseManifest` mode.
 */
export const docVersionPipelineSchema = z.object({
  strict: z.boolean().optional(),
  manifest: z.enum(manifestModes).optional(),
});

export type DocVersionPipeline = z.infer<typeof docVersionPipelineSchema>;

/**
 * One documentation version. `id` is the stable key used in routes (for example
 * `next`, `2.20`); `label` is the switcher display text; `ref` is the source ref
 * the content is loaded from (for example `main`, `v2.20.1`). `channel` tags the
 * support line for the switcher badge. `latest` marks the single canonical
 * version served at the site root (unprefixed); `hidden` builds a version but
 * keeps it out of the switcher (for example an unreleased `next`).
 */
export const docVersionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  ref: z.string().min(1),
  channel: z.enum(docChannels).optional(),
  latest: z.boolean().optional(),
  hidden: z.boolean().optional(),
  pipeline: docVersionPipelineSchema.optional(),
});

export type DocVersion = z.infer<typeof docVersionSchema>;

export interface ResolvedVersionPipeline {
  strict: boolean;
  manifest: ManifestMode;
}

/**
 * The pipeline a version builds with. Living refs (the `latest` release and
 * the `development` branch) can still be fixed, so they default to strict;
 * historical releases cannot be patched, so they default to lenient, with
 * every defect reported instead of failing the build. `version.pipeline`
 * overrides either field.
 */
export function resolveVersionPipeline(version: DocVersion): ResolvedVersionPipeline {
  const living = version.latest === true || version.channel === "development";
  const strict = version.pipeline?.strict ?? living;
  return { strict, manifest: version.pipeline?.manifest ?? (strict ? "strict" : "lenient") };
}

/**
 * The content-side version list (a `versions.json` authored in the content
 * repo). Beyond validating each entry, it enforces the invariants the engine
 * relies on: version ids are unique and prefix-free (no id is a path-prefix of
 * another, since routing matches ids across URL segments longest-first and a
 * prefixed pair would silently serve wrong-version content), and a non-empty
 * list marks exactly one version `latest` (the root alias).
 *
 * `@coder/docs-sources`' `createGitRefsProviderFromContent` consumes this:
 * it reads `versions.json` from the content repo's default branch, so that
 * branch is authoritative and publishing or hiding a version is a content PR.
 * Refer to that provider for the read path and its error handling.
 */
export const versionsSchema = z
  .array(docVersionSchema)
  .refine((versions) => new Set(versions.map((v) => v.id)).size === versions.length, {
    message: "version ids must be unique",
  })
  .refine(
    // The `${a.id}/` suffix means an id can never match itself, so the a === b
    // self-comparison is harmless (and `2.2` / `2.20` stays a legal pair).
    (versions) => !versions.some((a) => versions.some((b) => b.id.startsWith(`${a.id}/`))),
    { message: "no version id may be a path-prefix of another" },
  )
  .refine(
    (versions) => versions.length === 0 || versions.filter((v) => v.latest === true).length === 1,
    { message: "exactly one version must be marked latest" },
  );

/**
 * Parse and validate a content-side version list, throwing on malformed input so
 * a bad `versions.json` fails the build loudly.
 */
export function parseVersions(input: unknown): DocVersion[] {
  return versionsSchema.parse(input);
}

/**
 * The build-time seam the engine calls to assemble a multi-version site. The
 * engine never fetches content itself: `listVersions` enumerates the versions
 * that exist and `loadVersion` returns one version's `DocSource`.
 * Implementations live in `@coder/docs-sources`.
 */
export interface VersionsProvider {
  listVersions(): Promise<DocVersion[]>;
  loadVersion(version: DocVersion): Promise<DocSource>;
}
