import { mkdir, rm, writeFile } from "node:fs/promises";
import {
  type DocSource,
  type OpenApiPagesData,
  openApiDataDir,
  openApiDataFile,
} from "@coder/docs-config";
import { isLineAtLeast } from "@coder/docs-manifest/version-segment";
import { applyOpenApiReference } from "./openapi-reference.js";

export interface WithOpenApiReferenceOptions {
  logger?: Pick<Console, "log" | "warn">;
  /** Throw instead of keeping the Markdown reference when there is no Swagger document: set for a publish. */
  required?: boolean;
  /** The data file's name, without `.json`; defaults to the version id. */
  dataId?: string;
}

/** The oldest line whose Swagger document converts cleanly; older lines repeat operation ids. */
export const OPENAPI_MIN_LINE = "2.24";

const OPENAPI_OFF = new Set(["0", "false", "off", "no"]);
const OPENAPI_ON = new Set(["", "1", "true", "on", "yes"]);

/** Whether a version renders the generated reference: main and every line or tag from `minLine`, unless DOCS_OPENAPI turns it off. */
export function rendersOpenApi(
  version: { id: string },
  env: Record<string, string | undefined> = process.env,
  minLine: string = OPENAPI_MIN_LINE,
): boolean {
  const value = (env.DOCS_OPENAPI ?? "").trim().toLowerCase();
  if (OPENAPI_OFF.has(value)) return false;
  if (!OPENAPI_ON.has(value)) {
    throw new Error(
      `DOCS_OPENAPI must be 0, false, off or no to keep the Markdown reference, or 1, true, on, yes or unset to render it; got ${JSON.stringify(env.DOCS_OPENAPI)}`,
    );
  }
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
    openApiDataFile(appDir, dataId),
    JSON.stringify({
      document: reference.document,
      operations: reference.operations,
      anchors: reference.anchors,
      landing: reference.landing,
      schemas: reference.schemas,
    } satisfies OpenApiPagesData),
  );
  logger.log(
    `[sync] ${version.id}: API reference, ${Object.keys(reference.operations).length} operation pages in ${Date.now() - started} ms`,
  );
  const { dating } = reference;
  if (dating) {
    const stop =
      dating.stoppedAt === "no-history"
        ? ", the API document has no git history"
        : dating.stoppedAt
          ? `, stopped at the ${dating.stoppedAt}`
          : "";
    logger.log(
      `[sync] ${version.id}: API page dates, ${dating.dates.size} of ${dating.pages} dated (${new Set(dating.dates.values()).size} distinct) from ${dating.revisionsRead} revision(s)${stop}, ${dating.pages - dating.dates.size} undated${dating.uncommitted ? ` (${dating.uncommitted} uncommitted)` : ""}`,
    );
  }
  for (const warning of reference.warnings)
    logger.warn(`[sync] ${version.id}: openapi: ${warning}`);
  return next;
}
