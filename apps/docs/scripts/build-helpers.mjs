// Pure helpers for scripts/build-versions.mjs, split out so they can be unit
// tested without running a build (DOCS-845).
import { cp, mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Everything a single-version pass must not see: every other version's
 * content/<id> (so its collection slot compiles empty) and the shared
 * public/ (next build copies public/ into out/; the stitch copies it once
 * instead, keeping each pass's output image-free).
 *
 * @param {string} appDir
 * @param {ReadonlyArray<{ id: string }>} versions
 * @param {string} keepId - the version this pass compiles
 * @returns {string[]} absolute paths
 */
export function pathsToHold(appDir, versions, keepId) {
  const others = versions
    .filter((version) => version.id !== keepId)
    .map((version) => path.join(appDir, "content", version.id));
  return [...others, path.join(appDir, "public")];
}

/**
 * Move each existing path under holdDir with a same-filesystem rename, so it
 * is instant and reversible. Each move gets its own numbered directory:
 * basenames can collide (a version id and a directory can both be "main").
 * Missing paths are skipped.
 *
 * @param {string} holdDir
 * @param {readonly string[]} paths - absolute paths
 * @returns {Promise<Array<{ from: string; to: string }>>} the moves, for restorePaths
 */
export async function holdPaths(holdDir, paths) {
  const moves = [];
  for (const [index, from] of paths.entries()) {
    if (!(await exists(from))) continue;
    const to = path.join(holdDir, String(index), path.basename(from));
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
    moves.push({ from, to });
  }
  return moves;
}

/**
 * Undo holdPaths, last move first, recreating any parent directory a nested
 * version id (`release/2.36`) needs.
 *
 * @param {ReadonlyArray<{ from: string; to: string }>} moves
 */
export async function restorePaths(moves) {
  for (const { from, to } of [...moves].reverse()) {
    await mkdir(path.dirname(from), { recursive: true });
    await rename(to, from);
  }
}

/**
 * Overlay each source tree onto destDir in order, so a path present in
 * several sources ends up with the LAST one's file. The caller passes the
 * latest version last, so the root files every pass emits (404.html,
 * _not-found, the search index) ship from the latest version, the same
 * principle as the sync's public/ ordering. A missing source throws: a pass
 * that produced nothing is a build bug, not something to skip.
 *
 * @param {string} destDir
 * @param {readonly string[]} sourceDirs
 */
export async function unionInto(destDir, sourceDirs) {
  await mkdir(destDir, { recursive: true });
  for (const source of sourceDirs) {
    await cp(source, destDir, { recursive: true, force: true });
  }
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
