import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { coderPageSchema, createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { versions } from "./lib/versions";

// One collection per version slot, positionally matching lib/versions.ts
// (collection exports must be statically named, so the slots are fixed and the
// dirs vary with the version list). A slot beyond the version list globs a
// nonexistent directory and compiles to an empty collection. Every slot goes
// through this one helper (rather than repeating the `defineDocs` call inline)
// so a slot cannot be added later and forget `docs.schema`: it must be
// `coderPageSchema`, not fumadocs' default `pageSchema`, so a page's
// `premium_callout`/`experiments` frontmatter survives fumadocs-mdx's
// frontmatter validation instead of being silently stripped.
const versionDocs = (id: string | undefined) =>
  defineDocs({ dir: `content/${id}`, docs: { schema: coderPageSchema } });

export const docsV0 = versionDocs(versions[0]?.id);
export const docsV1 = versionDocs(versions[1]?.id);
export const docsV2 = versionDocs(versions[2]?.id);
export const docsV3 = versionDocs(versions[3]?.id);
export const docsV4 = versionDocs(versions[4]?.id);
export const docsV5 = versionDocs(versions[5]?.id);

// A static export has no deployment to ask, so premium and experimental
// blocks are resolved here: every block renders, labelled for an OSS reader.
export default defineConfig({
  mdxOptions: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
});
