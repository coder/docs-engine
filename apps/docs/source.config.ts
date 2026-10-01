import type { DocVersion } from "@coder/docs-config";
import { parseReleaseSchedule, STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { versionBaseUrl } from "@coder/docs-next/version-routing";
import {
  coderPageSchema,
  createCoderMdxOptions,
  processedMarkdownOptions,
} from "@coder/docs-transforms/mdx-config";
import { applyMdxPreset, defineConfig, defineDocs } from "fumadocs-mdx/config";
import imageSizes from "./.generated/image-sizes.json" with { type: "json" };
import releaseScheduleJson from "./.generated/release-schedule.json" with { type: "json" };
import { versions } from "./lib/versions";
import { normalizeBasePath } from "./scripts/single-version.mjs";

// The sync writes null when GitHub could not be reached; the Releases page
// then renders its authored fallback.
const releaseSchedule =
  releaseScheduleJson === null ? null : parseReleaseSchedule(releaseScheduleJson);
const releaseScheduleUrl = `${normalizeBasePath(process.env.DOCS_BASE_PATH)}/releases.json`;

// The prefix the two links the MDX pipeline injects (the licensing link in the
// default premium callout, the feature-stages link on an experimental block)
// must carry, so a reader of an archived version stays in that version. Both
// are added after the sync has already prefixed every corpus link, so the
// compile has to be told the same value the sync used: `versionBaseUrl`, the
// exact function scripts/sync-docs.mjs passes as `baseUrl`. It returns "/" for
// the root-served `latest` version, which as a prefix is the empty string.
const versionLinkPrefix = (version: DocVersion | undefined): string => {
  if (!version) return "";
  const baseUrl = versionBaseUrl(version);
  return baseUrl === "/" ? "" : baseUrl;
};

// A static export has no deployment to ask, so premium and experimental
// blocks are resolved at compile time: every block renders, labelled for an
// OSS reader.
const coderMdxOptionsFor = (version: DocVersion | undefined) =>
  createCoderMdxOptions({
    renderContext: STATIC_DOCS_RENDER_CONTEXT,
    linkPrefix: versionLinkPrefix(version),
    imageSizes,
    releaseSchedule,
    releaseScheduleUrl,
  });

// One collection per version slot, positionally matching lib/versions.ts
// (collection exports must be statically named, so the slots are fixed and the
// dirs vary with the version list). A slot beyond the version list globs a
// nonexistent directory and compiles to an empty collection. Every slot goes
// through this one helper (rather than repeating the `defineDocs` call inline)
// so a slot cannot be added later and forget `docs.schema`: it must be
// `coderPageSchema`, not fumadocs' default `pageSchema`, so a page's
// `premium_callout`/`experiments` frontmatter survives fumadocs-mdx's
// frontmatter validation instead of being silently stripped.
//
// The MDX options are per collection rather than global because `linkPrefix`
// differs per version. A collection-level `mdxOptions` replaces fumadocs'
// defaults wholesale, so it goes through `applyMdxPreset` — the same wrapper
// fumadocs applies to `defineConfig`'s global `mdxOptions` — and the pipeline
// is otherwise identical to the one below.
const versionDocs = (version: DocVersion | undefined) =>
  defineDocs({
    dir: `content/${version?.id}`,
    docs: {
      schema: coderPageSchema,
      mdxOptions: applyMdxPreset(coderMdxOptionsFor(version)),
      // Keep each page's post-rendered Markdown (`page.data.getText`), which
      // the routes under app/llms.mdx/ emit as that page's Markdown twin and
      // llms-full.txt concatenates. Without it those routes have nothing to
      // serve and fail the build rather than shipping empty files.
      //
      // The base path has to be passed in: Next applies its own `basePath` to
      // the links a PAGE renders, but this snapshot is taken in the remark
      // phase and never passes through that, so without it every link in
      // every twin would point outside the deployment.
      postprocess: {
        includeProcessedMarkdown: processedMarkdownOptions({
          basePath: process.env.DOCS_BASE_PATH,
        }),
      },
    },
  });

export const docsV0 = versionDocs(versions[0]);
export const docsV1 = versionDocs(versions[1]);
export const docsV2 = versionDocs(versions[2]);
export const docsV3 = versionDocs(versions[3]);
export const docsV4 = versionDocs(versions[4]);
export const docsV5 = versionDocs(versions[5]);

// The global fallback, for any collection that does not set its own options
// (there is none today). Root-served, so no link prefix.
export default defineConfig({
  mdxOptions: coderMdxOptionsFor(undefined),
});
