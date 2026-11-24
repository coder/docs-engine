import { readFile } from "node:fs/promises";
import { type OpenApiPagesData, openApiDataFile } from "@coder/docs-config";

/**
 * Reads the REST API reference data a sync wrote under `appDir`, at render
 * time rather than as an import, so the document stays out of the server
 * bundle. `idFor` names a version's data file; a version with no file has no
 * generated reference, nor does one `idFor` maps to undefined. Each file is read once.
 */
export function createOpenApiDataLoader(
  appDir: string,
  idFor: (versionId: string | undefined) => string | undefined,
): (versionId: string | undefined) => Promise<OpenApiPagesData | undefined> {
  const cache = new Map<string, Promise<OpenApiPagesData | undefined>>();
  return (versionId) => {
    const id = idFor(versionId);
    if (id === undefined) return Promise.resolve(undefined);
    let cached = cache.get(id);
    if (!cached) {
      cached = readFile(openApiDataFile(appDir, id), "utf8").then(
        (text): OpenApiPagesData => JSON.parse(text),
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      cache.set(id, cached);
    }
    return cached;
  };
}
