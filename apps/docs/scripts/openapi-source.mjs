// Where a version's Swagger document comes from, and where the sync leaves the
// generated API reference data for the page renderer.
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { applyOpenApiReference } from "@coder/docs-build";
import { DEFAULT_MAX_FILE_BYTES, readContainedFile } from "@coder/docs-sources";

const execFileAsync = promisify(execFile);
export const SWAGGER_PATH = "coderd/apidoc/swagger.json";

export const openApiDir = (appDir) => path.join(appDir, ".generated", "openapi");

function parseSwagger(text, where) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${SWAGGER_PATH} at ${where} is not valid JSON`);
  }
}

/**
 * The Swagger document of the checkout a `docs/` tree sits in, or undefined
 * when there is none. Read with the docs tree's own guarantees: no symbolic
 * links, a regular file under the per-file cap, inside the checkout.
 */
export async function swaggerFromTree(docsRoot) {
  const checkout = path.dirname(path.resolve(docsRoot));
  const text = await readContainedFile(checkout, SWAGGER_PATH, DEFAULT_MAX_FILE_BYTES);
  return text === undefined ? undefined : parseSwagger(text, checkout);
}

/** The Swagger document at a ref of the sync's cached clone, or undefined when the ref has none. */
export async function swaggerFromClone(cacheDir, ref) {
  for (const rev of [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`, ref]) {
    let stdout;
    try {
      // A blob over the cap fails the read rather than being buffered.
      ({ stdout } = await execFileAsync("git", ["-C", cacheDir, "show", `${rev}:${SWAGGER_PATH}`], {
        maxBuffer: DEFAULT_MAX_FILE_BYTES,
      }));
    } catch (error) {
      if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        throw new Error(
          `${SWAGGER_PATH} at ${ref} is over the ${DEFAULT_MAX_FILE_BYTES}-byte limit`,
        );
      }
      continue;
    }
    return parseSwagger(stdout, ref);
  }
  return undefined;
}

/** Which versions render the generated reference: the mainline only, unless DOCS_OPENAPI_VERSIONS=all. */
export function rendersOpenApi(version, env = process.env) {
  if (env.DOCS_OPENAPI === "0") return false;
  return env.DOCS_OPENAPI_VERSIONS === "all" || version.latest === true;
}

export async function clearOpenApi(appDir) {
  await rm(openApiDir(appDir), { recursive: true, force: true });
}

/**
 * Swap the version's Markdown API reference for one page per operation and
 * write the data the renderer needs. Returns the source unchanged when there
 * is no Swagger document.
 */
export async function withOpenApiReference(appDir, version, source, swagger) {
  if (!swagger) {
    console.warn(`[sync] ${version.id}: no ${SWAGGER_PATH}; keeping the Markdown API reference`);
    return source;
  }
  const started = Date.now();
  const { source: next, reference } = await applyOpenApiReference(source, swagger);
  await mkdir(openApiDir(appDir), { recursive: true });
  await writeFile(
    path.join(openApiDir(appDir), `${version.id}.json`),
    JSON.stringify({
      document: reference.document,
      operations: reference.operations,
      anchors: reference.anchors,
      landing: reference.landing,
    }),
  );
  console.log(
    `[sync] ${version.id}: API reference from ${SWAGGER_PATH}, ${Object.keys(reference.operations).length} operation pages in ${Date.now() - started} ms`,
  );
  for (const warning of reference.warnings)
    console.warn(`[sync] ${version.id}: openapi: ${warning}`);
  return next;
}
