import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readContainedFile } from "./contained-file.js";
import { DEFAULT_MAX_FILE_BYTES } from "./read-tree.js";

const execFileAsync = promisify(execFile);

/** Where coder/coder keeps the Swagger 2.0 document the REST API reference is built from. */
export const SWAGGER_PATH = "coderd/apidoc/swagger.json";

function parseSwagger(text: string, where: string): unknown {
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
export async function swaggerFromTree(docsRoot: string): Promise<unknown> {
  const checkout = path.dirname(path.resolve(docsRoot));
  const text = await readContainedFile(checkout, SWAGGER_PATH, DEFAULT_MAX_FILE_BYTES);
  return text === undefined ? undefined : parseSwagger(text, checkout);
}

const errorCode = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

/** The object id `spec` names in the clone, or undefined when it names nothing; any other git failure throws. */
async function resolveObject(cacheDir: string, spec: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("git", [
      "-C",
      cacheDir,
      "rev-parse",
      "--verify",
      "--quiet",
      "--end-of-options",
      spec,
    ]);
    return stdout.trim();
  } catch (error) {
    if (errorCode(error) === 1) return undefined;
    throw error;
  }
}

/** The Swagger document at a ref of a git clone, or undefined when the ref has none. */
export async function swaggerFromClone(cacheDir: string, ref: string): Promise<unknown> {
  for (const rev of [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`, ref]) {
    const commit = await resolveObject(cacheDir, `${rev}^{commit}`);
    if (commit === undefined) continue;
    const blob = await resolveObject(cacheDir, `${commit}:${SWAGGER_PATH}`);
    if (blob === undefined) return undefined;
    let stdout: string;
    try {
      // A blob over the cap fails the read rather than being buffered.
      ({ stdout } = await execFileAsync("git", ["-C", cacheDir, "cat-file", "blob", blob], {
        maxBuffer: DEFAULT_MAX_FILE_BYTES,
      }));
    } catch (error) {
      if (errorCode(error) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        throw new Error(
          `${SWAGGER_PATH} at ${ref} is over the ${DEFAULT_MAX_FILE_BYTES}-byte limit`,
        );
      }
      throw error;
    }
    return parseSwagger(stdout, ref);
  }
  throw new Error(`${JSON.stringify(ref)} is not a branch, tag or commit of the clone`);
}
