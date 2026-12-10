import { CODE_SERVER_PRODUCT } from "@coder/docs-config";
import { createVersionedLlmsRoutes, llmsSectionFor } from "@coder/docs-next";
import { sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";
import { normalizeBasePath } from "../scripts/single-version.mjs";
import { TRAILING_SLASH } from "../scripts/site-url.mjs";

/**
 * The plain-text channel's route modules, shared by the six route files under
 * app/: the per-page Markdown twins, staged under `llms.mdx/`, `llms.txt`,
 * and `llms-full.txt`, once for the root-served `latest` version and once under a
 * `[version]` segment for every other version.
 *
 * The same versions and sources the page route reads, so a per-version build
 * pass emits exactly the pages it compiled. The links these files carry are
 * root-relative and get the same base path Next applies to routes.
 */
export const llms = createVersionedLlmsRoutes({
  versions,
  source: sourceFor,
  sections: [llmsSectionFor(CODE_SERVER_PRODUCT)],
  basePath: normalizeBasePath(process.env.DOCS_BASE_PATH),
  trailingSlash: TRAILING_SLASH,
});
