import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { ApiDocumentHistory, ApiDocumentRevision } from "@coder/docs-config";

const execFileAsync = promisify(execFile);

const COMMIT_HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const NULL_OBJECT = /^0+$/;

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

/** The shallow-boundary commits of the repository around `cwd`, or undefined outside a git work tree. */
async function shallowBoundary(cwd: string): Promise<Set<string> | undefined> {
  let shallowFlag: string;
  try {
    shallowFlag = (await git(cwd, ["rev-parse", "--is-shallow-repository"])).trim();
  } catch {
    return undefined;
  }
  const boundary = new Set<string>();
  if (shallowFlag === "true") {
    const shallowFile = (await git(cwd, ["rev-parse", "--git-path", "shallow"])).trim();
    const listed = await readFile(path.resolve(cwd, shallowFile), "utf8");
    for (const line of listed.split("\n")) if (line.trim()) boundary.add(line.trim());
  }
  return boundary;
}

async function hasCommit(cwd: string, rev: string): Promise<boolean> {
  try {
    await git(cwd, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
    return true;
  } catch {
    return false;
  }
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
  const boundary = await shallowBoundary(docsRoot);
  if (!boundary) return undefined;
  if (!(await hasCommit(docsRoot, "HEAD"))) return new Map();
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

export interface ReadGitFileHistoryOptions {
  /** The commit to read the history back from; defaults to `HEAD`. */
  rev?: string;
  /** Per-blob size cap in bytes. */
  maxBytes: number;
}

/**
 * The commits that changed `relPath` (relative to `cwd`) on `rev`'s
 * first-parent line, newest first, with each one's blob, the same walk
 * `readGitLastModified` makes for the docs tree. The list stops at a shallow
 * boundary, whose parent is unknown. `undefined` outside a git work tree.
 */
export async function readGitFileHistory(
  cwd: string,
  relPath: string,
  options: ReadGitFileHistoryOptions,
): Promise<ApiDocumentHistory | undefined> {
  const { rev = "HEAD", maxBytes } = options;
  const boundary = await shallowBoundary(cwd);
  if (!boundary) return undefined;
  const read = (blobs: readonly string[]) => readBlobs(cwd, blobs, maxBytes);
  if (!(await hasCommit(cwd, rev))) return { revisions: [], complete: true, read };
  const log = await git(cwd, [
    "--literal-pathspecs",
    "log",
    "-z",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-renames",
    "--raw",
    "--no-abbrev",
    "--format=%x01%H%x00%cI",
    rev,
    "--",
    relPath,
  ]);
  return { ...parseFileHistoryLog(log, boundary), read };
}

/**
 * The revisions in `git log -z --raw --no-abbrev --format=%x01%H%x00%cI`
 * output for one path, newest first, cut after the first shallow-boundary
 * commit. The history is complete when its oldest commit added the file.
 */
export function parseFileHistoryLog(
  log: string,
  boundary: ReadonlySet<string> = new Set(),
): Pick<ApiDocumentHistory, "revisions" | "complete"> {
  const revisions: ApiDocumentRevision[] = [];
  let added = false;
  for (const record of log.split("\x01")) {
    if (record === "") continue;
    const [hash = "", date = "", raw = ""] = record.split("\0");
    const fields = raw.trim().replace(/^:/, "").split(" ");
    const blob = fields[3] ?? "";
    const status = fields[4] ?? "";
    if (
      !COMMIT_HASH.test(hash) ||
      Number.isNaN(Date.parse(date)) ||
      !COMMIT_HASH.test(blob) ||
      !/^[ACDMT]/.test(status)
    ) {
      throw new Error(`@coder/docs-sources: unexpected git log record ${JSON.stringify(record)}`);
    }
    revisions.push({ commit: hash, date, ...(NULL_OBJECT.test(blob) ? {} : { blob }) });
    if (boundary.has(hash)) return { revisions, complete: false };
    added = status === "A";
  }
  return { revisions, complete: revisions.length === 0 || added };
}

/** The remote a partial clone fetches its missing objects from, if it is one. */
async function promisorRemote(cwd: string): Promise<string | undefined> {
  const listed = await git(cwd, ["config", "--get-regexp", "^remote\\..*\\.promisor$"]).catch(
    () => "",
  );
  for (const line of listed.split("\n")) {
    const match = /^remote\.(.+)\.promisor\s+true$/i.exec(line.trim());
    if (match?.[1]) return match[1];
  }
  return undefined;
}

/**
 * Each blob's text, in order. In a blob-less clone the missing blobs are
 * fetched in one request first, so the remote sends them as deltas of each
 * other instead of one whole document per lazy fetch.
 */
async function readBlobs(
  cwd: string,
  blobs: readonly string[],
  maxBytes: number,
): Promise<string[]> {
  for (const blob of blobs) {
    if (!COMMIT_HASH.test(blob)) throw new Error(`@coder/docs-sources: not a blob id: ${blob}`);
  }
  if (blobs.length === 0) return [];
  const listed = await git(cwd, [
    "rev-list",
    "--objects",
    "--missing=print",
    "--no-object-names",
    ...blobs,
  ]);
  const missing = listed
    .split("\n")
    .filter((line) => line.startsWith("?"))
    .map((line) => line.slice(1));
  const remote = missing.length > 0 ? await promisorRemote(cwd) : undefined;
  if (remote) {
    await git(cwd, [
      "-c",
      "protocol.ext.allow=never",
      "-c",
      "fetch.negotiationAlgorithm=noop",
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "--recurse-submodules=no",
      "--filter=blob:none",
      remote,
      ...missing,
    ]).catch(() => {
      // git still fetches each blob on read, one request at a time; say why the walk is slow.
      console.warn(
        `@coder/docs-sources: fetching ${missing.length} blob(s) in one request failed; reading them one at a time`,
      );
    });
  }
  const texts: string[] = [];
  const checked = (await catFile(cwd, "--batch-check", blobs)).toString("utf8").split("\n");
  for (const [index, blob] of blobs.entries()) {
    const [name, type, sizeText] = (checked[index] ?? "").split(" ");
    const size = Number(sizeText);
    if (name !== blob || type !== "blob" || !Number.isInteger(size)) {
      throw new Error(`@coder/docs-sources: could not read blob ${blob}: ${checked[index] ?? ""}`);
    }
    if (size > maxBytes) {
      throw new Error(
        `@coder/docs-sources: blob ${blob} is ${size} bytes, over the ${maxBytes}-byte per-file limit`,
      );
    }
  }
  const out = await catFile(cwd, "--batch", blobs);
  let at = 0;
  for (const blob of blobs) {
    const header = out.subarray(at, out.indexOf(0x0a, at)).toString("utf8");
    const [name, type, sizeText] = header.split(" ");
    const size = Number(sizeText);
    if (name !== blob || type !== "blob" || !Number.isInteger(size)) {
      throw new Error(
        `@coder/docs-sources: unexpected git cat-file header ${JSON.stringify(header)}`,
      );
    }
    const start = at + header.length + 1;
    texts.push(out.subarray(start, start + size).toString("utf8"));
    at = start + size + 1;
  }
  return texts;
}

/** `git cat-file` in a batch mode over `blobs`, as one process. */
function catFile(
  cwd: string,
  mode: "--batch" | "--batch-check",
  blobs: readonly string[],
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-C", cwd, "cat-file", mode], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`git cat-file ${mode} exited ${code}: ${Buffer.concat(errors)}`));
    });
    child.stdin.end(`${blobs.join("\n")}\n`);
  });
}
