import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { versions } from "./lib/versions";

// One collection per version slot, positionally matching lib/versions.ts
// (collection exports must be statically named, so the slots are fixed and the
// dirs vary with the version list).
export const docsV0 = defineDocs({ dir: `content/${versions[0]?.id}` });
export const docsV1 = defineDocs({ dir: `content/${versions[1]?.id}` });
export const docsV2 = defineDocs({ dir: `content/${versions[2]?.id}` });

export default defineConfig({ mdxOptions: coderMdxOptions });
