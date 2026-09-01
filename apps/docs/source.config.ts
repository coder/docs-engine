import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { versions } from "./lib/versions";

// One collection per version slot, positionally matching lib/versions.ts
// (collection exports must be statically named, so the slots are fixed and the
// dirs vary with the version list). A slot beyond the version list globs a
// nonexistent directory and compiles to an empty collection.
export const docsV0 = defineDocs({ dir: `content/${versions[0]?.id}` });
export const docsV1 = defineDocs({ dir: `content/${versions[1]?.id}` });
export const docsV2 = defineDocs({ dir: `content/${versions[2]?.id}` });
export const docsV3 = defineDocs({ dir: `content/${versions[3]?.id}` });
export const docsV4 = defineDocs({ dir: `content/${versions[4]?.id}` });
export const docsV5 = defineDocs({ dir: `content/${versions[5]?.id}` });

export default defineConfig({ mdxOptions: coderMdxOptions });
