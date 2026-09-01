import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";

export const docs = defineDocs({ dir: "content/docs" });

export default defineConfig({ mdxOptions: coderMdxOptions });
