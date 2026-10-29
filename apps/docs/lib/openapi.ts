import { readFile } from "node:fs/promises";
import path from "node:path";
import type { OpenApiPagesData } from "@coder/docs-config";
import { createOpenApiRenderBody } from "@coder/docs-next/openapi";

const cache = new Map<string, Promise<OpenApiPagesData | undefined>>();

// Read at render time rather than imported, so the document stays out of the server bundle.
function load(versionId: string | undefined): Promise<OpenApiPagesData | undefined> {
  const id = versionId ?? "";
  let cached = cache.get(id);
  if (!cached) {
    const file = path.join(process.cwd(), ".generated", "openapi", `${id}.json`);
    cached = readFile(file, "utf8").then(
      (text) => JSON.parse(text) as OpenApiPagesData,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      },
    );
    cache.set(id, cached);
  }
  return cached;
}

export const renderApiReference = createOpenApiRenderBody(load);
