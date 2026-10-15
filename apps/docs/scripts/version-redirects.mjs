// Read and validate the `docs/redirects.json` of the exact content commit a version is built from.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseVersionRedirectsFile, serializeVersionRedirects } from "@coder/docs-manifest";

/**
 * The artifact body for a docs tree: the file's rules, validated and
 * normalized. A missing file means no rules and still yields a body, so the
 * router can tell "no rules" from "published before this existed". An invalid
 * file throws and fails the version's build.
 *
 * @param {string} docsRoot - the `docs/` directory of the commit being built
 * @returns {Promise<{ body: string; count: number }>}
 */
export async function readVersionRedirects(docsRoot) {
  const file = path.join(docsRoot, "redirects.json");
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return { body: serializeVersionRedirects([]), count: 0 };
  }
  let rules;
  try {
    rules = parseVersionRedirectsFile(text);
  } catch (error) {
    throw new Error(
      `docs/redirects.json is invalid, so this version is not published: ${error.message}`,
    );
  }
  return { body: serializeVersionRedirects(rules), count: rules.length };
}
