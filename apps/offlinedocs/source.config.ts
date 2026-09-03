import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { coderPageSchema, createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";

// `docs.schema` is `coderPageSchema` (not fumadocs' default `pageSchema`) so a
// page's `premium_callout`/`experiments` frontmatter survives fumadocs-mdx's
// frontmatter validation instead of being silently stripped.
export const docs = defineDocs({ dir: "content/docs", docs: { schema: coderPageSchema } });

// A static export has no deployment to ask, so premium and experimental
// blocks are resolved here: every block renders, labelled for an OSS reader.
export default defineConfig({
  mdxOptions: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
});
