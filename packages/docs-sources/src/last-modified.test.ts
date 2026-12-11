import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { promisify } from "node:util";
import { parseLastModifiedLog, readGitFileHistory, readGitLastModified } from "./last-modified.js";

const execFileAsync = promisify(execFile);

let root: string;
let repo: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "docs-sources-lastmod-"));
  repo = path.join(root, "repo");
  await mkdir(repo);
  await git(repo, "init", "-q", "-b", "main");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
const COMMIT_OPTS = [...IDENTITY, "-c", "commit.gpgsign=false"];

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", [...COMMIT_OPTS, ...args], { cwd });
  return stdout;
}

async function gitAt(date: string, ...args: string[]): Promise<void> {
  await execFileAsync("git", [...COMMIT_OPTS, ...args], {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
}

async function write(rel: string, content: string): Promise<void> {
  const abs = path.join(repo, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

/** Commit everything staged or changed, at a fixed committer date. */
async function commitAt(date: string): Promise<void> {
  await git(repo, "add", "--all");
  await gitAt(date, "commit", "-q", "--allow-empty", "-m", date);
}

test("each file gets the committer date of its newest change, with its offset", async () => {
  await write("docs/a.md", "a\n");
  await write("docs/admin/b.md", "b\n");
  await write("README.md", "outside docs\n");
  await commitAt("2026-01-01T10:00:00+02:00");
  await write("docs/a.md", "a, edited\n");
  await commitAt("2026-02-01T09:30:00-05:00");
  await write("README.md", "edited outside docs\n");
  await commitAt("2026-03-01T00:00:00Z");

  const dates = await readGitLastModified(path.join(repo, "docs"));
  assert.deepEqual(
    dates,
    new Map([
      ["a.md", "2026-02-01T09:30:00-05:00"],
      ["admin/b.md", "2026-01-01T10:00:00+02:00"],
    ]),
  );
});

test("a renamed file dates from the rename, not from its last edit", async () => {
  await write("docs/old.md", "content\n");
  await commitAt("2026-01-01T00:00:00Z");
  await rename(path.join(repo, "docs/old.md"), path.join(repo, "docs/new.md"));
  await commitAt("2026-04-01T00:00:00Z");

  const dates = await readGitLastModified(path.join(repo, "docs"));
  assert.equal(dates?.get("new.md"), "2026-04-01T00:00:00Z");
});

test("an untracked file has no date, and an uncommitted edit keeps the last commit's", async () => {
  await write("docs/tracked.md", "t\n");
  await commitAt("2026-01-01T00:00:00Z");
  await write("docs/tracked.md", "t, not committed\n");
  await write("docs/untracked.md", "u\n");

  const dates = await readGitLastModified(path.join(repo, "docs"));
  assert.equal(dates?.get("tracked.md"), "2026-01-01T00:00:00Z");
  assert.equal(dates?.has("untracked.md"), false);
});

test("a merge dates its changes from when it landed on the first-parent line", async () => {
  await write("docs/a.md", "a\n");
  await commitAt("2026-01-01T00:00:00Z");
  await git(repo, "checkout", "-q", "-b", "topic");
  await write("docs/b.md", "b\n");
  await commitAt("2026-02-01T00:00:00Z");
  await git(repo, "checkout", "-q", "main");
  await gitAt("2026-03-01T00:00:00Z", "merge", "-q", "--no-ff", "-m", "merge", "topic");

  const dates = await readGitLastModified(path.join(repo, "docs"));
  assert.equal(dates?.get("a.md"), "2026-01-01T00:00:00Z");
  assert.equal(dates?.get("b.md"), "2026-03-01T00:00:00Z");
});

test("a shallow clone leaves out every file last changed at or before its boundary", async () => {
  await write("docs/old.md", "old\n");
  await write("docs/edited.md", "v1\n");
  await commitAt("2026-01-01T00:00:00Z");
  await write("docs/middle.md", "m\n");
  await commitAt("2026-02-01T00:00:00Z");
  await write("docs/edited.md", "v2\n");
  await commitAt("2026-03-01T00:00:00Z");

  const depth1 = path.join(root, "depth1");
  await git(root, "clone", "-q", "--depth", "1", `file://${repo}`, depth1);
  assert.deepEqual(await readGitLastModified(path.join(depth1, "docs")), new Map());

  const depth2 = path.join(root, "depth2");
  await git(root, "clone", "-q", "--depth", "2", `file://${repo}`, depth2);
  assert.deepEqual(
    await readGitLastModified(path.join(depth2, "docs")),
    new Map([["edited.md", "2026-03-01T00:00:00Z"]]),
  );

  const full = path.join(root, "full");
  await git(root, "clone", "-q", "--filter=blob:none", `file://${repo}`, full);
  assert.deepEqual(
    await readGitLastModified(path.join(full, "docs")),
    new Map([
      ["edited.md", "2026-03-01T00:00:00Z"],
      ["middle.md", "2026-02-01T00:00:00Z"],
      ["old.md", "2026-01-01T00:00:00Z"],
    ]),
  );
});

test("a repository with no commits dates nothing; a plain directory has no map", async () => {
  await write("docs/a.md", "a\n");
  assert.deepEqual(await readGitLastModified(path.join(repo, "docs")), new Map());

  const plain = path.join(root, "plain");
  await mkdir(plain);
  assert.equal(await readGitLastModified(plain), undefined);
});

test("parseLastModifiedLog keeps names with spaces and refuses a malformed record", () => {
  const hash = "a".repeat(40);
  const log = `\x01${hash}\x002026-01-01T00:00:00Z\x00\nsub dir/a b.md\x00c.md\x00`;
  assert.deepEqual(
    parseLastModifiedLog(log),
    new Map([
      ["sub dir/a b.md", "2026-01-01T00:00:00Z"],
      ["c.md", "2026-01-01T00:00:00Z"],
    ]),
  );
  assert.throws(() => parseLastModifiedLog("\x01not-a-hash\x00date\x00"), /unexpected git log/);
});

const API = "api/swagger.json";
const MAX = 1024 * 1024;

test("a file's history lists the commits that changed it, newest first, with each blob", async () => {
  await write(API, '{"v":1}');
  await commitAt("2026-01-01T00:00:00+02:00");
  await write("docs/a.md", "a\n");
  await commitAt("2026-01-15T00:00:00Z");
  await write(API, '{"v":2}');
  await commitAt("2026-02-01T09:30:00-05:00");

  const history = await readGitFileHistory(repo, API, { maxBytes: MAX });
  assert.deepEqual(
    history?.revisions.map(({ date }) => date),
    ["2026-02-01T09:30:00-05:00", "2026-01-01T00:00:00+02:00"],
  );
  assert.equal(history?.complete, true);
  const blobs = history?.revisions.map(({ blob }) => blob ?? "") ?? [];
  assert.deepEqual(await history?.read(blobs), ['{"v":2}', '{"v":1}']);
});

test("a merge changes the file when it lands on the first-parent line", async () => {
  await write(API, '{"v":1}');
  await commitAt("2026-01-01T00:00:00Z");
  await git(repo, "checkout", "-q", "-b", "topic");
  await write(API, '{"v":2}');
  await commitAt("2026-02-01T00:00:00Z");
  await git(repo, "checkout", "-q", "main");
  await gitAt("2026-03-01T00:00:00Z", "merge", "-q", "--no-ff", "-m", "merge", "topic");

  const history = await readGitFileHistory(repo, API, { maxBytes: MAX });
  assert.deepEqual(
    history?.revisions.map(({ date }) => date),
    ["2026-03-01T00:00:00Z", "2026-01-01T00:00:00Z"],
  );
});

test("a deleted file's revision has no blob, and a shallow clone's history stops at its boundary", async () => {
  await write(API, '{"v":1}');
  await commitAt("2026-01-01T00:00:00Z");
  await rm(path.join(repo, API));
  await commitAt("2026-02-01T00:00:00Z");
  await write(API, '{"v":3}');
  await commitAt("2026-03-01T00:00:00Z");

  const full = await readGitFileHistory(repo, API, { maxBytes: MAX });
  assert.deepEqual(
    full?.revisions.map(({ blob }) => blob !== undefined),
    [true, false, true],
  );

  // At depth 2 the boundary commit has no file, so the commit after it is known to add it.
  const depth2 = path.join(root, "depth2");
  await git(root, "clone", "-q", "--depth", "2", `file://${repo}`, depth2);
  const readded = await readGitFileHistory(depth2, API, { maxBytes: MAX });
  assert.equal(readded?.complete, true);
  assert.deepEqual(
    readded?.revisions.map(({ date }) => date),
    ["2026-03-01T00:00:00Z"],
  );

  const depth1 = path.join(root, "depth1");
  await git(root, "clone", "-q", "--depth", "1", `file://${repo}`, depth1);
  const cut = await readGitFileHistory(depth1, API, { maxBytes: MAX });
  assert.equal(cut?.complete, false);
  assert.deepEqual(
    cut?.revisions.map(({ date }) => date),
    ["2026-03-01T00:00:00Z"],
  );
});

test("a blob-less clone fetches the revisions it reads", async () => {
  for (const [index, date] of ["2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"].entries()) {
    await write(API, JSON.stringify({ v: index }));
    await commitAt(date);
  }
  await git(repo, "config", "uploadpack.allowFilter", "true");
  await git(repo, "config", "uploadpack.allowAnySHA1InWant", "true");
  const clone = path.join(root, "blobless");
  await git(root, "clone", "-q", "--filter=blob:none", "--no-checkout", `file://${repo}`, clone);

  const history = await readGitFileHistory(clone, API, { maxBytes: MAX });
  const blobs = history?.revisions.map(({ blob }) => blob ?? "") ?? [];
  const missing = await git(clone, "rev-list", "--objects", "--missing=print", ...blobs);
  assert.equal(missing.split("\n").filter((line) => line.startsWith("?")).length, 2);
  assert.deepEqual(await history?.read(blobs), ['{"v":1}', '{"v":0}']);
});

test("a blob over the size cap is refused before it is read", async () => {
  await write(API, "x".repeat(64));
  await commitAt("2026-01-01T00:00:00Z");
  const history = await readGitFileHistory(repo, API, { maxBytes: 16 });
  await assert.rejects(
    history?.read(history.revisions.map(({ blob }) => blob ?? "")) ?? Promise.resolve(),
    /over the 16-byte per-file limit/,
  );
});

test("a file outside a git work tree has no history, and an untracked one has no revisions", async () => {
  const plain = path.join(root, "plain");
  await mkdir(plain);
  assert.equal(await readGitFileHistory(plain, API, { maxBytes: MAX }), undefined);
  await write("README.md", "r\n");
  await commitAt("2026-01-01T00:00:00Z");
  await write(API, "{}");
  const history = await readGitFileHistory(repo, API, { maxBytes: MAX });
  assert.deepEqual(history?.revisions, []);
});
