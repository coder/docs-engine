import { readFile } from "node:fs/promises";
import path from "node:path";
import { type OpenApiPagesData, createOpenApiRenderBody } from "@coder/docs-next/openapi";

let cached: Promise<OpenApiPagesData | undefined> | undefined;

// Read at render time rather than imported, so the document stays out of the server bundle.
function load(): Promise<OpenApiPagesData | undefined> {
  cached ??= readFile(path.join(process.cwd(), ".generated", "openapi", "main.json"), "utf8").then(
    (text) => JSON.parse(text) as OpenApiPagesData,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  return cached;
}

export const renderApiReference = createOpenApiRenderBody(load);
