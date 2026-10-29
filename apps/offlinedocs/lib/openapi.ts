import { readFile } from "node:fs/promises";
import type { OpenApiPagesData } from "@coder/docs-config";
import { createOpenApiRenderBody } from "@coder/docs-next/openapi";
import { openApiDataFile } from "../scripts/sync-helpers.mjs";

let cached: Promise<OpenApiPagesData | undefined> | undefined;

// Read at render time rather than imported, so the document stays out of the server bundle.
function load(): Promise<OpenApiPagesData | undefined> {
  cached ??= readFile(openApiDataFile(process.cwd()), "utf8").then(
    (text) => JSON.parse(text) as OpenApiPagesData,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  return cached;
}

export const renderApiReference = createOpenApiRenderBody(load);
