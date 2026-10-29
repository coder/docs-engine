import path from "node:path";

/** Where a sync leaves each version's REST API reference data, which the page renderer reads. */
export const openApiDataDir = (appDir: string): string =>
  path.join(appDir, ".generated", "openapi");

const DATA_ID = /^[\w-][\w.-]*$/;

/** The data file of one version, named by `id`: the version id, or a fixed name for a single-version export. */
export function openApiDataFile(appDir: string, id: string): string {
  if (!DATA_ID.test(id)) throw new Error(`not an API reference data id: ${JSON.stringify(id)}`);
  return path.join(openApiDataDir(appDir), `${id}.json`);
}
