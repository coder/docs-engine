import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DocSource } from "@coder/docs-config";
import { isLineAtLeast } from "@coder/docs-manifest/version-segment";
import { applyOpenApiReference } from "./openapi-reference.js";

/** Where a sync leaves each version's REST API reference data, which the page renderer reads. */
export const openApiDataDir = (appDir: string): string =>
  path.join(appDir, ".generated", "openapi");

export interface WithOpenApiReferenceOptions {
  logger?: Pick<Console, "log" | "warn">;
  /** Throw instead of keeping the Markdown reference when there is no Swagger document: set for a publish. */
  required?: boolean;
  /** The data file's name, without `.json`; defaults to the version id. */
  dataId?: string;
}

/** The oldest line whose Swagger document converts cleanly; older lines repeat operation ids. */
export const OPENAPI_MIN_LINE = "2.24";

/** Whether a version renders the generated reference: main and every line or tag from `minLine`, unless DOCS_OPENAPI=0. */
export function rendersOpenApi(
  version: { id: string },
  env: Record<string, string | undefined> = process.env,
  minLine: string = OPENAPI_MIN_LINE,
): boolean {
  if (env.DOCS_OPENAPI === "0") return false;
  return isLineAtLeast(version.id, minLine);
}

export async function clearOpenApi(appDir: string): Promise<void> {
  await rm(openApiDataDir(appDir), { recursive: true, force: true });
}

/**
 * Swaps the version's Markdown API reference for one page per operation and
 * writes the data the renderer needs. Returns the source unchanged when there
 * is no Swagger document.
 */
export async function withOpenApiReference(
  appDir: string,
  version: { id: string },
  source: DocSource,
  swagger: unknown,
  options: WithOpenApiReferenceOptions = {},
): Promise<DocSource> {
  const { logger = console, required = false, dataId = version.id } = options;
  if (swagger === undefined) {
    const message = `${version.id}: no Swagger document (coderd/apidoc/swagger.json)`;
    if (required) throw new Error(`${message}, so a publish would ship the Markdown API reference`);
    logger.warn(`[sync] ${message}; keeping the Markdown API reference`);
    return source;
  }
  const started = Date.now();
  const { source: next, reference } = await applyOpenApiReference(source, swagger);
  await mkdir(openApiDataDir(appDir), { recursive: true });
  await writeFile(
    path.join(openApiDataDir(appDir), `${dataId}.json`),
    JSON.stringify({
      document: reference.document,
      operations: reference.operations,
      anchors: reference.anchors,
      landing: reference.landing,
      schemas: reference.schemas,
    }),
  );
  logger.log(
    `[sync] ${version.id}: API reference, ${Object.keys(reference.operations).length} operation pages in ${Date.now() - started} ms`,
  );
  for (const warning of reference.warnings)
    logger.warn(`[sync] ${version.id}: openapi: ${warning}`);
  return next;
}
