import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { coderPageSchema, createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { versions } from "./lib/versions";

// One collection per version slot, positionally matching lib/versions.ts
// (collection exports must be statically named, so the slots are fixed and the
// dirs vary with the version list). A slot beyond the version list globs a
// nonexistent directory and compiles to an empty collection. `docs.schema`
// is `coderPageSchema` (not fumadocs' default `pageSchema`) so a page's
// `premium_callout`/`experiments` frontmatter survives fumadocs-mdx's
// frontmatter validation instead of being silently stripped.
export const docsV0 = defineDocs({
  dir: `content/${versions[0]?.id}`,
  docs: { schema: coderPageSchema },
});
export const docsV1 = defineDocs({
  dir: `content/${versions[1]?.id}`,
  docs: { schema: coderPageSchema },
});
export const docsV2 = defineDocs({
  dir: `content/${versions[2]?.id}`,
  docs: { schema: coderPageSchema },
});
export const docsV3 = defineDocs({
  dir: `content/${versions[3]?.id}`,
  docs: { schema: coderPageSchema },
});
export const docsV4 = defineDocs({
  dir: `content/${versions[4]?.id}`,
  docs: { schema: coderPageSchema },
});
export const docsV5 = defineDocs({
  dir: `content/${versions[5]?.id}`,
  docs: { schema: coderPageSchema },
});

// A static export has no deployment to ask, so premium and experimental
// blocks are resolved here: every block renders, labelled for an OSS reader.
export default defineConfig({
  mdxOptions: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
});
