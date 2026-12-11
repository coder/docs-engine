// Pure helpers for scripts/build-versions.mjs, split out so they can be unit
// tested without running a build.
import { cp, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { RESERVED_ROUTES } from "@coder/docs-build";
import { isVersionShapedSegment } from "@coder/docs-manifest/version-segment";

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
  for (const { from, to } of moves.toReversed()) {
    await mkdir(path.dirname(from), { recursive: true });
    await rename(to, from);
  }
}

const NEXT_CHUNKS_PREFIX = `_next${path.sep}`;

/**
 * Overlay each source tree onto destDir in order, so a path present in
 * several sources ends up with the LAST one's file. The caller passes the
 * latest version last, so the root files every pass emits (404.html,
 * _not-found, the search index) ship from the latest version, the same
 * principle as the sync's public/ ordering. A missing source throws: a pass
 * that produced nothing is a build bug, not something to skip.
 *
 * Before copying, every `_next/`-prefixed file already present in destDir is
 * checked for byte identity against the incoming one: each pass emits its
 * own hashed chunks, so a same-named chunk must be byte-identical across
 * passes, or a page from one pass could end up loading another pass's code.
 * Every other path keeps last-wins semantics (a colliding 404.html or
 * _not-found page still overwrites, by design).
 *
 * @param {string} destDir
 * @param {readonly string[]} sourceDirs
 */
export async function unionInto(destDir, sourceDirs) {
  await mkdir(destDir, { recursive: true });
  for (const source of sourceDirs) {
    for (const rel of await listFiles(source)) {
      if (!rel.startsWith(NEXT_CHUNKS_PREFIX)) continue;
      const destFile = path.join(destDir, rel);
      if (!(await exists(destFile))) continue;
      const [incoming, existing] = await Promise.all([
        readFile(path.join(source, rel)),
        readFile(destFile),
      ]);
      if (!incoming.equals(existing)) {
        throw new Error(`chunk collision with different content: ${rel}`);
      }
    }
    await cp(source, destDir, { recursive: true, force: true });
  }
}

/**
 * Where a file Next exports under `trailingSlash: false` is published, or
 * undefined to leave it in place. A page Next writes as `<route>.html` moves to
 * `<route>/index.html`, the layout every archived version already has, so the
 * router maps a page path to the same key for all of them; the home
 * `index.html` and the static host's `404.html` keep their names. A version
 * root's navigation payload (`v2.36.txt`, `@v2.36.4.txt`) moves beside its
 * page as `index.txt`, where the router answers a request for `<root>.txt`.
 * Every other payload stays at `<route>.txt`, the URL the client requests.
 *
 * @param {string} file - an export-relative path with forward slashes.
 * @returns {string | undefined}
 */
export function nestedPagePath(file) {
  if (file.endsWith(".html")) {
    if (file === "index.html" || file === "404.html" || file.endsWith("/index.html")) {
      return undefined;
    }
    // Deliberately every other .html file, not only routes Next emitted; the tests pin it.
    return `${file.slice(0, -".html".length)}/index.html`;
  }
  if (file.endsWith(".txt") && !file.includes("/")) {
    const root = file.slice(0, -".txt".length);
    if (isVersionShapedSegment(root)) return `${root}/index.txt`;
  }
  return undefined;
}

/**
 * Every `nestedPagePath` move an export needs, refusing one whose target the
 * export already holds, since that would publish one page's bytes at another's URL.
 *
 * @param {readonly string[]} files - export-relative paths with forward slashes.
 * @returns {{ from: string; to: string }[]}
 */
export function nestedPageMoves(files) {
  const present = new Set(files);
  const moves = [];
  for (const from of files) {
    const to = nestedPagePath(from);
    if (to === undefined) continue;
    if (present.has(to)) throw new Error(`the exported page ${from} collides with ${to}`);
    present.add(to);
    moves.push({ from, to });
  }
  return moves;
}

/**
 * Apply `nestedPageMoves` inside an export directory (a pass's `out/`).
 *
 * @param {string} dir
 * @returns {Promise<number>} how many files moved.
 */
export async function nestExportedPages(dir) {
  const files = (await listFiles(dir)).map((rel) => rel.split(path.sep).join("/"));
  const moves = nestedPageMoves(files);
  for (const { from, to } of moves) {
    const target = path.join(dir, ...to.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await rename(path.join(dir, ...from.split("/")), target);
  }
  return moves.length;
}

/**
 * The number of pages (`index.html` files) a completed stage emitted for one
 * version, for the per-pass assertion against the slug manifest. `stageDir`
 * is a pass's renamed `out/`; `prefixSegments` is that version's URL prefix
 * (`versionPrefix(version)`: `[]` for the latest version, `["v2.36"]` and the like
 * otherwise). The `index.html` at the prefix root itself counts — it is the
 * version's root page, route `""`. For the latest version (`prefixSegments`
 * empty, served at the site root) the top-level `404/`, `_not-found/`, any
 * version-shaped directory, and any route in `RESERVED_ROUTES` are excluded:
 * those are shared build output, other versions' pages, and the app's own
 * routes, not this version's pages. A missing prefix directory
 * returns 0 rather than throwing, so the caller can report the mismatch
 * itself.
 *
 * @param {string} stageDir
 * @param {readonly string[]} prefixSegments
 * @returns {Promise<number>}
 */
export async function countPages(stageDir, prefixSegments) {
  const root = path.join(stageDir, ...prefixSegments);
  if (!(await exists(root))) return 0;
  const pages = (await listFiles(root)).filter((rel) => path.basename(rel) === "index.html");
  if (prefixSegments.length > 0) return pages.length;
  return pages.filter((rel) => !isExcludedRootTopLevel(rel)).length;
}

/**
 * Whether a path (relative to the root-served latest version) falls under a
 * top-level directory that is not one of that version's own pages: the
 * shared 404/_not-found pair, another version's prefix directory, or a route
 * the app owns. A top-level file itself (no directory component, e.g.
 * `index.html`) is never excluded.
 *
 * @param {string} rel
 * @returns {boolean}
 */
function isExcludedRootTopLevel(rel) {
  const segments = rel.split(path.sep);
  if (segments.length < 2) return false;
  const top = segments[0];
  const route = segments.join("/");
  return (
    top === "404" ||
    top === "_not-found" ||
    isVersionShapedSegment(top) ||
    RESERVED_ROUTES.some((reserved) => route.startsWith(`${reserved}/`))
  );
}

/**
 * Total bytes of every file under dir, recursively (directory entries
 * themselves are not counted). Backs the `[build] stitching N stages (X MB)`
 * log line: the peak disk cost of holding every completed pass at once,
 * before the stitch frees them.
 *
 * @param {string} dir
 * @returns {Promise<number>}
 */
export async function dirSize(dir) {
  const files = await listFiles(dir);
  const stats = await Promise.all(files.map((rel) => stat(path.join(dir, rel))));
  return stats.reduce((total, fileStat) => total + fileStat.size, 0);
}

/**
 * Empty a `.next/` directory before a pass, optionally keeping `.next/cache/`.
 *
 * Turbopack's build cache lives under `.next/cache/`, and a warm cache from a
 * different module graph costs memory and time rather than saving them, so a
 * multi-version build starts every pass cold. A single-version build has one
 * pass, and the only cache that can be sitting there is an earlier build of
 * the same version (the publisher restores exactly one, keyed by version);
 * that one is worth keeping. Everything else under `.next/` goes either way.
 *
 * @param {string} nextDir - the app's `.next/` directory
 * @param {{ keepCache: boolean }} options
 */
export async function clearNextDir(nextDir, { keepCache }) {
  if (!keepCache) {
    await rm(nextDir, { recursive: true, force: true });
    return;
  }
  let entries;
  try {
    entries = await readdir(nextDir);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry === "cache") continue;
    await rm(path.join(nextDir, entry), { recursive: true, force: true });
  }
}

/**
 * Every file under dir, recursively, as paths relative to dir. Kept private
 * to this module: the parity e2e deliberately keeps its own copy rather than
 * importing this one, so a change here cannot silently change what the e2e
 * verifies.
 *
 * @param {string} dir
 * @param {string} [rel]
 * @returns {Promise<string[]>}
 */
async function listFiles(dir, rel = "") {
  const entries = await readdir(path.join(dir, rel), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryRel = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(dir, entryRel)));
    else files.push(entryRel);
  }
  return files;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The environment for `next build`: one worker per Turbopack loader pool unless the caller chose a width.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function nextBuildEnv(env) {
  return { TURBO_TASKS_AVAILABLE_PARALLELISM: "1", ...env };
}
