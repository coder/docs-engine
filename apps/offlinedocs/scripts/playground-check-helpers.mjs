import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { OPENAPI_PLAYGROUND_MARKERS } from "@coder/docs-next/next-config";

/**
 * Every JavaScript file under a static export that holds fumadocs-openapi
 * playground code, with the markers it holds. Throws when the directory is
 * missing or has no JavaScript, so a broken build never passes as clean.
 * @param {string} exportDir
 * @returns {Promise<{ file: string, markers: string[] }[]>}
 */
export async function findPlaygroundCode(exportDir) {
  const entries = await readdir(exportDir, { recursive: true, withFileTypes: true }).catch(
    (error) => {
      throw new Error(`playground-check: ${exportDir} is missing; build first (${error.message})`);
    },
  );
  const files = entries
    .filter((entry) => entry.isFile() && /\.[cm]?js$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted();
  if (files.length === 0) throw new Error(`playground-check: no JavaScript under ${exportDir}`);
  const found = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    const markers = OPENAPI_PLAYGROUND_MARKERS.filter((marker) => text.includes(marker));
    if (markers.length > 0) found.push({ file: path.relative(exportDir, file), markers });
  }
  return found;
}
