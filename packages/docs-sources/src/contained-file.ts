import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MAX_FILE_BYTES } from "./read-tree.js";

/**
 * Reads one file of a checkout by its path relative to the checkout root,
 * with the same guarantees the tree walk gives the docs tree: no symbolic
 * link anywhere from the root down, a regular file, under the per-file size
 * cap, and still inside the root once resolved. Returns `undefined` when the
 * file does not exist. Errors name the path, never the content.
 */
export async function readContainedFile(
  root: string,
  relPath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): Promise<string | undefined> {
  if (path.isAbsolute(relPath) || relPath.split(/[\\/]/).includes("..")) {
    throw new Error(`@coder/docs-sources: ${relPath} must be a path inside the checkout`);
  }
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`@coder/docs-sources: ${root} is not a real directory`);
  }
  let current = root;
  const segments = relPath.split(/[\\/]/).filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (info.isSymbolicLink()) {
      throw new Error(`@coder/docs-sources: ${relPath} passes through a symbolic link`);
    }
    const last = index === segments.length - 1;
    if (last ? !info.isFile() : !info.isDirectory()) {
      throw new Error(`@coder/docs-sources: ${relPath} is not a regular file`);
    }
    if (last && info.size > maxBytes) {
      throw new Error(
        `@coder/docs-sources: ${relPath} is ${info.size} bytes, over the ${maxBytes}-byte per-file limit`,
      );
    }
  }
  const realRoot = await realpath(root);
  const realFile = await realpath(current);
  if (!realFile.startsWith(`${realRoot}${path.sep}`)) {
    throw new Error(`@coder/docs-sources: ${relPath} resolves outside the checkout`);
  }
  return readFile(realFile, "utf8");
}
