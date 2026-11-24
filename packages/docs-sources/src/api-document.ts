import { readContainedFile } from "./contained-file.js";
import { DEFAULT_MAX_FILE_BYTES } from "./read-tree.js";

/** Where coder/coder keeps the Swagger 2.0 document the REST API reference is built from. */
export const SWAGGER_PATH = "coderd/apidoc/swagger.json";

/**
 * The JSON document at `relPath` in a checkout, or undefined when there is
 * none. Read with the docs tree's own guarantees: no symbolic links, a
 * regular file under the per-file cap, inside the checkout.
 */
export async function readApiDocument(
  checkout: string,
  relPath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): Promise<unknown> {
  const text = await readContainedFile(checkout, relPath, maxBytes);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`@coder/docs-sources: ${relPath} is not valid JSON`);
  }
}
