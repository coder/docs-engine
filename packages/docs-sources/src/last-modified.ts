import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const COMMIT_HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Each file's last change under `docsRoot`, keyed by its POSIX path relative to
 * `docsRoot`: the committer date (ISO 8601 with offset) of the newest commit on
 * the checked-out line that changed it. Unknown dates (untracked, or before a
 * shallow boundary) have no entry; `undefined` outside a git work tree.
 */
export async function readGitLastModified(
  docsRoot: string,
): Promise<Map<string, string> | undefined> {
  let shallowFlag: string;
  try {
    shallowFlag = (await git(docsRoot, ["rev-parse", "--is-shallow-repository"])).trim();
  } catch {
    return undefined;
  }
  const boundary = new Set<string>();
  if (shallowFlag === "true") {
    const shallowFile = (await git(docsRoot, ["rev-parse", "--git-path", "shallow"])).trim();
    const listed = await readFile(path.resolve(docsRoot, shallowFile), "utf8");
    for (const line of listed.split("\n")) if (line.trim()) boundary.add(line.trim());
  }

  try {
    await git(docsRoot, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  } catch {
    return new Map();
  }
  const log = await git(docsRoot, [
    "log",
    "-z",
    "--first-parent",
    "--diff-merges=first-parent",
    // Rename detection reads blobs, which a blob-less clone fetches one at a time.
    "--no-renames",
    "--name-only",
    "--relative",
    "--format=%x01%H%x00%cI",
    "HEAD",
    "--",
    ".",
  ]);
  return parseLastModifiedLog(log, boundary);
}

/**
 * Each path's newest date from `git log -z --name-only --format=%x01%H%x00%cI`
 * output, newest commit first. A path first seen in a shallow-boundary commit
 * is left out, since that commit lists every file as added.
 */
export function parseLastModifiedLog(
  log: string,
  boundary: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const dates = new Map<string, string>();
  const seen = new Set<string>();
  for (const record of log.split("\x01")) {
    if (record === "") continue;
    const [hash = "", date = "", ...names] = record.split("\0");
    if (!COMMIT_HASH.test(hash) || Number.isNaN(Date.parse(date))) {
      throw new Error(`@coder/docs-sources: unexpected git log record ${JSON.stringify(record)}`);
    }
    for (const [index, raw] of names.entries()) {
      const name = index === 0 ? raw.replace(/^\n/, "") : raw;
      if (name === "" || seen.has(name)) continue;
      seen.add(name);
      if (!boundary.has(hash)) dates.set(name, date);
    }
  }
  return dates;
}
