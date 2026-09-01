import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type DocImage,
  type DocSource,
  type DocVersion,
  parseVersions,
  type VersionsProvider,
} from "@coder/docs-config";
import { type ReadDocTreeOptions, readDocTree } from "./read-tree.js";

const execFileAsync = promisify(execFile);

export interface GitRefsProviderOptions extends ReadDocTreeOptions {
  /**
   * The content repository to clone: any git URL or local path `git clone`
   * accepts, for example `https://github.com/coder/coder.git`.
   */
  repo: string;
  /**
   * The versions to serve. Each `version.ref` is any git ref in `repo`: a
   * branch (a preview), a tag (a release), or a commit SHA. Branches and tags
   * are both just refs, so one provider covers both.
   */
  versions: DocVersion[];
  /** Local directory the repo is cloned into and reused across loads. */
  cacheDir: string;
  /** Subdirectory within the repo that holds the docs. Defaults to `docs`. */
  docsPath?: string;
}

/**
 * A `VersionsProvider` backed by a git clone of the content repo. It clones
 * `repo` once into `cacheDir` (and fetches on later builds), then loads each
 * version from a detached worktree checked out at its `ref`, reading the whole
 * docs folder. A full clone keeps every ref and the history available, so the
 * same provider serves branch previews and tagged releases.
 *
 * Loads are serialized so concurrent builds never race on the shared clone's
 * worktree bookkeeping; the version counts involved make this a non-issue.
 */
export function createGitRefsProvider(options: GitRefsProviderOptions): VersionsProvider {
  const { versions, ...coreOptions } = options;
  const core = createGitCore(coreOptions);

  return {
    listVersions: async (): Promise<DocVersion[]> => versions,
    loadVersion: core.loadVersion,
  };
}

export interface GitRefsContentProviderOptions extends Omit<GitRefsProviderOptions, "versions"> {
  /**
   * Repo-relative path of the version list file read from the default branch.
   * Defaults to `versions.json` inside `docsPath` (so `docs/versions.json`).
   */
  versionsFile?: string;
}

/**
 * A `VersionsProvider` that reads the version list itself from the content
 * repo: `versions.json` on the repo's default branch is authoritative, so
 * publishing or hiding a docs version is a content PR rather than a deploy
 * config change. Deploy config can still pass an explicit list to
 * `createGitRefsProvider` as the override path (for example previews).
 *
 * It shares the clone/fetch/worktree machinery with `createGitRefsProvider`.
 * `listVersions` asks the remote for its default branch (`git ls-remote
 * --symref origin HEAD`, so an upstream rename is picked up; the clone's
 * `origin/HEAD` is only a fallback), resolves that branch `origin/<ref>`-first
 * so a warm cache serves the freshly fetched commit, and reads the version
 * file from that commit via `git show` without materializing a worktree. A
 * missing or malformed file rejects with the resolved path and ref named.
 *
 * `listVersions` reads the file once and memoizes the result for the provider
 * instance, matching how the clone/fetch step is memoized; a new provider per
 * build observes upstream changes. A failed read is not memoized.
 */
export function createGitRefsProviderFromContent(
  options: GitRefsContentProviderOptions,
): VersionsProvider {
  const { versionsFile, ...coreOptions } = options;
  const { repo, cacheDir, docsPath = "docs" } = coreOptions;
  const file = versionsFile ?? path.posix.join(docsPath, "versions.json");
  const core = createGitCore(coreOptions);

  let listed: Promise<DocVersion[]> | undefined;
  const listVersions = (): Promise<DocVersion[]> => {
    if (!listed) {
      // Do not memoize a failed read: a transient git failure would otherwise
      // brick every later listVersions for this provider's lifetime.
      listed = core
        .withLock(async () => {
          await core.prepare();
          return readContentVersions(repo, cacheDir, file);
        })
        .catch((error) => {
          listed = undefined;
          throw error;
        });
    }
    return listed;
  };

  return { listVersions, loadVersion: core.loadVersion };
}

interface GitCore {
  prepare(): Promise<void>;
  withLock<T>(op: () => Promise<T>): Promise<T>;
  loadVersion(version: DocVersion): Promise<DocSource>;
}

/**
 * The clone/fetch/worktree machinery shared by both git providers: a memoized
 * clone-or-fetch, the lock serializing operations on the shared clone, and the
 * worktree-based `loadVersion`.
 */
function createGitCore(options: Omit<GitRefsProviderOptions, "versions">): GitCore {
  const { repo, cacheDir, docsPath = "docs", ...readOptions } = options;
  const worktreeRoot = path.join(os.tmpdir(), "coder-docs-sources-worktrees");
  const imagesRoot = path.join(os.tmpdir(), "coder-docs-sources-images");

  let prepared: Promise<void> | undefined;
  const prepare = (): Promise<void> => {
    if (!prepared) {
      // Do not memoize a failed clone/fetch: a transient git failure would
      // otherwise brick every later loadVersion for this provider's lifetime.
      prepared = ensureClone(repo, cacheDir).catch((error) => {
        prepared = undefined;
        throw error;
      });
    }
    return prepared;
  };

  let lock: Promise<void> = Promise.resolve();
  const withLock = <T>(op: () => Promise<T>): Promise<T> => {
    const run = lock.then(op, op);
    lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return {
    prepare,
    withLock,
    loadVersion: (version: DocVersion): Promise<DocSource> =>
      withLock(async () => {
        await prepare();
        const commit = await resolveCommit(cacheDir, version.ref, repo);
        await mkdir(worktreeRoot, { recursive: true });
        const worktree = path.join(worktreeRoot, randomUUID());
        await runGit(["-C", cacheDir, "worktree", "add", "--detach", worktree, commit]);
        try {
          const source = await readDocTree(path.join(worktree, docsPath), readOptions);
          // The worktree is disposed in the finally below, but the DocImage
          // contract promises sourcePath is readable at build time — so image
          // bytes are copied to a per-commit dir that outlives this call. These
          // dirs are never removed here (the provider cannot know when the
          // caller is done reading them): growth is bounded by distinct commits
          // loaded, and reclamation leans on OS tmp reaping.
          const images = await persistImages(source.images, path.join(imagesRoot, commit));
          return { ...source, images };
        } finally {
          await runGit(["-C", cacheDir, "worktree", "remove", "--force", worktree]).catch(
            () => undefined,
          );
          await rm(worktree, { recursive: true, force: true }).catch(() => undefined);
        }
      }),
  };
}

/**
 * Read and validate the version list from `file` on the content repo's default
 * branch. Assumes the clone in `cacheDir` is already prepared and the caller
 * holds the provider lock.
 */
async function readContentVersions(
  repo: string,
  cacheDir: string,
  file: string,
): Promise<DocVersion[]> {
  const branch = await resolveDefaultBranch(cacheDir, repo);
  const commit = await resolveCommit(cacheDir, branch, repo);
  const location = `"${file}" at ${branch} (${commit.slice(0, 12)}) in ${repo}`;
  let raw: string;
  try {
    raw = await runGit(["-C", cacheDir, "show", `${commit}:${file}`]);
  } catch (error) {
    throw new Error(
      `@coder/docs-sources: could not read ${location}: the default branch has no such file`,
      { cause: error },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `@coder/docs-sources: ${location} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  try {
    return parseVersions(parsed);
  } catch (error) {
    throw new Error(
      `@coder/docs-sources: invalid version list in ${location}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * Resolve the content repo's default branch name. Ask the remote directly
 * (`git ls-remote --symref origin HEAD`): the clone's local `origin/HEAD` can
 * be unset, and goes stale if upstream renames its default branch. The local
 * symref is kept as a fallback for remotes that do not report one.
 */
async function resolveDefaultBranch(cacheDir: string, repo: string): Promise<string> {
  const remote = await runGit(["-C", cacheDir, "ls-remote", "--symref", "origin", "HEAD"]).catch(
    () => "",
  );
  const fromRemote = remote.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m)?.[1];
  if (fromRemote) {
    return fromRemote;
  }
  const local = await runGit(["-C", cacheDir, "symbolic-ref", "refs/remotes/origin/HEAD"]).catch(
    () => "",
  );
  const fromLocal = local.trim().match(/^refs\/remotes\/origin\/(.+)$/)?.[1];
  if (fromLocal) {
    return fromLocal;
  }
  throw new Error(`@coder/docs-sources: could not determine the default branch of ${repo}`);
}

async function ensureClone(repo: string, cacheDir: string): Promise<void> {
  if (await isDirectory(path.join(cacheDir, ".git"))) {
    const origin = (
      await runGit(["-C", cacheDir, "remote", "get-url", "origin"]).catch(() => "")
    ).trim();
    if (origin === repo) {
      await runGit([
        "-C",
        cacheDir,
        "fetch",
        "--tags",
        "--prune",
        "--prune-tags",
        "--force",
        "origin",
      ]);
      return;
    }
    // The cached clone points at a different repo than requested (a provider
    // reconfigured to a fork or mirror while reusing cacheDir). Fetching would
    // serve the old origin's content, so discard the stale clone and re-clone.
    await rm(cacheDir, { recursive: true, force: true });
  }
  await mkdir(path.dirname(cacheDir), { recursive: true });
  await runGit(["clone", "--", repo, cacheDir]);
}

/**
 * Resolve a ref to a concrete commit SHA. Try the `origin/<ref>` remote-tracking
 * form first, then the bare ref. A warm clone keeps a stale local copy of the
 * default branch (git never fast-forwards a checked-out branch on fetch), so
 * preferring `origin/<ref>` serves the freshly fetched commit instead of that
 * stale local branch; tags and bare SHAs have no `origin/` form and fall through
 * to the bare ref.
 */
async function resolveCommit(cacheDir: string, ref: string, repo: string): Promise<string> {
  for (const candidate of [`origin/${ref}`, ref]) {
    const commit = await revParse(cacheDir, candidate);
    if (commit) {
      return commit;
    }
  }
  throw new Error(`@coder/docs-sources: could not resolve git ref "${ref}" in ${repo}`);
}

async function revParse(cacheDir: string, rev: string): Promise<string | undefined> {
  try {
    const stdout = await runGit([
      "-C",
      cacheDir,
      "rev-parse",
      "--verify",
      "--quiet",
      `${rev}^{commit}`,
    ]);
    const commit = stdout.trim();
    return commit.length > 0 ? commit : undefined;
  } catch {
    return undefined;
  }
}

async function persistImages(images: DocImage[], destRoot: string): Promise<DocImage[]> {
  const persisted: DocImage[] = [];
  for (const image of images) {
    const dest = path.join(destRoot, image.path.replace(/^\/+/, ""));
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(image.sourcePath, dest);
    persisted.push({ ...image, sourcePath: dest });
  }
  return persisted;
}

async function runGit(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}
