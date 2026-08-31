import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DocImage, DocSource, DocVersion, VersionsProvider } from "@coder/docs-config";
import { type ReadDocTreeOptions, readDocTree } from "./read-tree";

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
  const { repo, versions, cacheDir, docsPath = "docs", ...readOptions } = options;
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
    listVersions: async (): Promise<DocVersion[]> => versions,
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
