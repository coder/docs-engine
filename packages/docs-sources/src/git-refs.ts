import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { cp, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { readApiDocument } from "./api-document.js";
import { readGitFileHistory } from "./last-modified.js";
import {
  type DocImage,
  type DocSource,
  type DocVersion,
  type VersionsProvider,
  parseVersions,
  resolveVersionPipeline,
} from "@coder/docs-config";
import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  type ReadDocTreeOptions,
  readDocTree,
} from "./read-tree.js";

const execFileAsync = promisify(execFile);

/**
 * Directory under `cacheDir` holding the provider's own state: temporary
 * worktrees, persisted per-commit image bytes, and tag-resolution bookkeeping.
 * It lives inside `cacheDir` (not a fixed `os.tmpdir()` path) so the state is
 * scoped to the caller's cache: a world-shared predictable tmp path invites
 * cross-build races and TOCTOU substitution on shared hosts.
 *
 * It lives under `.git/` specifically because that is the one path inside
 * `cacheDir` that git never checks out: `cacheDir` itself is the clone's
 * working tree, so any other location is content-controlled — a symlink
 * committed at that path on the content repo's default branch would be checked
 * out and silently redirect the provider's writes (and, worst, the recursive
 * `rm` in `reapStaleImageDirs`) to wherever the content repo pointed it.
 * Being inside `cacheDir`'s `.git` also means the state is still discarded by
 * the re-clone `rm` in `ensureClone`, exactly like before.
 */
const STATE_DIR = path.join(".git", "docs-sources");

/** Per-commit image dirs untouched for this long are reaped before a persist. */
const STALE_IMAGE_DIR_MS = 24 * 60 * 60 * 1000;

export interface GitRefsProviderOptions extends Omit<ReadDocTreeOptions, "manifestMode"> {
  /**
   * The content repository to clone. Allowed forms: an `https` or `ssh` URL
   * (the scp-like `user@host:path` shorthand included) or a local filesystem
   * path. Other transports — notably git's `ext::` remote helper, which turns
   * a repo string into arbitrary command execution — are refused.
   */
  repo: string;
  /**
   * The versions to serve. Each `version.ref` is a git ref in `repo`: a
   * branch (a preview), a tag (a release), or a full 40-hex commit SHA.
   * Branches and tags are both just refs, so one provider covers both.
   * Each version's pipeline (`resolveVersionPipeline`) picks its manifest mode,
   * independently of whatever `strict` value a caller passes to `syncDocSource`.
   */
  versions: DocVersion[];
  /** Local directory the repo is cloned into and reused across loads. */
  cacheDir: string;
  /** Subdirectory within the repo that holds the docs. Defaults to `docs`. */
  docsPath?: string;
  /** Repo-relative path of a JSON API document to read from each version's checkout onto its source as `apiDocument`. */
  apiDocument?: string;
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
  const maxFileBytes = coreOptions.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const core = createGitCore(coreOptions);

  let listed: Promise<DocVersion[]> | undefined;
  const listVersions = (): Promise<DocVersion[]> => {
    if (!listed) {
      // Do not memoize a failed read: a transient git failure would otherwise
      // brick every later listVersions for this provider's lifetime.
      listed = core
        .withLock(async () => {
          await core.prepare();
          return readContentVersions(repo, cacheDir, file, maxFileBytes);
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
  const {
    repo,
    cacheDir,
    docsPath = "docs",
    apiDocument: apiDocumentPath,
    ...readOptions
  } = options;
  const worktreeRoot = path.join(cacheDir, STATE_DIR, "worktrees");
  const imagesRoot = path.join(cacheDir, STATE_DIR, "images");
  const maxFileBytes = readOptions.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = readOptions.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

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
          const source = await readDocTree(path.join(worktree, docsPath), {
            ...readOptions,
            manifestMode: resolveVersionPipeline(version).manifest,
          });
          // The worktree is disposed in the finally below, but the DocImage
          // contract promises sourcePath is readable at build time — so image
          // bytes are copied to a per-commit dir that outlives this call. The
          // provider cannot know when the caller is done reading them, so
          // dirs from earlier builds are only reaped best-effort once stale,
          // keeping growth bounded on persistent machines.
          await reapStaleImageDirs(imagesRoot, commit);
          const images = await persistImages(source.images, path.join(imagesRoot, commit), {
            maxFileBytes,
            maxTotalBytes,
          });
          const apiDocument =
            apiDocumentPath === undefined
              ? undefined
              : await readApiDocument(worktree, apiDocumentPath, maxFileBytes);
          // Read from the shared clone, which outlives the worktree for the later blob reads.
          const apiDocumentHistory =
            apiDocument !== undefined && apiDocumentPath !== undefined && readOptions.lastModified
              ? await readGitFileHistory(cacheDir, apiDocumentPath, {
                  rev: commit,
                  maxBytes: maxFileBytes,
                })
              : undefined;
          return {
            ...source,
            images,
            ...(apiDocument === undefined ? {} : { apiDocument }),
            ...(apiDocumentHistory ? { apiDocumentHistory } : {}),
          };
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
  maxFileBytes: number,
): Promise<DocVersion[]> {
  const branch = await resolveDefaultBranch(cacheDir, repo);
  const commit = await resolveCommit(cacheDir, branch, repo);
  const location = `"${file}" at ${branch} (${commit.slice(0, 12)}) in ${redactRepoUrl(repo)}`;
  // Size the blob before `git show` materializes it: without this the read is
  // bounded only by runGit's maxBuffer, and this file is read on every load.
  let sizeRaw: string;
  try {
    sizeRaw = await runGit(["-C", cacheDir, "cat-file", "-s", `${commit}:${file}`]);
  } catch (error) {
    throw new Error(
      `@coder/docs-sources: could not read ${location}: the default branch has no such file`,
      { cause: error },
    );
  }
  const size = Number.parseInt(sizeRaw.trim(), 10);
  if (Number.isFinite(size) && size > maxFileBytes) {
    throw new Error(
      `@coder/docs-sources: ${location} is ${size} bytes, over the ${maxFileBytes}-byte per-file limit`,
    );
  }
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
  // `ls-remote` is a network op against origin's configured URL, so pin
  // `protocol.ext.allow=never` here exactly as clone/fetch do — a tampered
  // clone config (or a `url.<base>.insteadOf` rewrite) must not be able to
  // drive the command-execution transport through this call either. The
  // configured remote is already credential-free (see `ensureClone`), so any
  // credentials `repo` carries are supplied fresh here via the same
  // per-invocation header mechanism, never persisted.
  const { extraHeaderEnv } = splitRepoCredentials(repo);
  const remote = await runGit(
    ["-C", cacheDir, "-c", "protocol.ext.allow=never", "ls-remote", "--symref", "origin", "HEAD"],
    extraHeaderEnv,
  ).catch(() => "");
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
  throw new Error(
    `@coder/docs-sources: could not determine the default branch of ${redactRepoUrl(repo)}`,
  );
}

/**
 * Strip URL userinfo (`user:token@`) from a repo URL so credential-bearing
 * `DOCS_REPO`-style values never reach build logs or error messages. The
 * scp-like `user@host:path` shorthand drops its user part too; values that
 * are neither (local paths) pass through unchanged.
 */
export function redactRepoUrl(repo: string): string {
  try {
    const url = new URL(repo);
    if (url.username || url.password) {
      url.username = "";
      url.password = "";
      return url.href;
    }
    return repo;
  } catch {
    // Not a WHATWG URL: cover git's scp-like `user@host:path` shorthand.
    return repo.replace(/^[^@/\s]+@(?=[^/:]+:)/, "");
  }
}

/** Matches `scheme://user[:pass]@` so userinfo can be scrubbed from any text. */
const URL_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi;

export interface SplitRepoCredentials {
  /**
   * `repo` with any userinfo removed. Safe to pass to `git clone`, store as
   * the configured remote, and compare against a cached clone's origin — an
   * http(s) URL is equivalent with or without credentials for that purpose.
   * An http(s) `repo` is always WHATWG-normalized (`url.href`), whether or
   * not it carried credentials, so the credentialed and credential-free forms
   * of the same address compare equal; anything that is not an http(s) URL
   * (ssh, scp-like, local paths) passes through as `repo` unchanged.
   */
  url: string;
  /**
   * Present only when `repo` carried http(s) userinfo. Env vars that set
   * `http.<url>.extraHeader` for exactly one git invocation via
   * `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0`, so the
   * `Authorization: Basic …` header reaches git's HTTP transport without
   * ever being written to `.git/config` (an env var, unlike `git -c`, cannot
   * be read back by an unrelated `git config` inspection of the repo either).
   */
  extraHeaderEnv?: Record<string, string>;
}

/**
 * Split an http(s) repo URL's userinfo (`user:token@`) out into a
 * per-invocation `Authorization: Basic` header, so callers never need to hand
 * git a credentialed URL. scp-like `user@host:path` addresses, `ssh://` URLs,
 * local paths, and already credential-free URLs pass through unchanged with
 * no header — ssh authenticates through its own agent/key mechanism, not an
 * HTTP header, so there is nothing to extract there.
 */
export function splitRepoCredentials(repo: string): SplitRepoCredentials {
  let url: URL;
  try {
    url = new URL(repo);
  } catch {
    // Not a WHATWG URL: the scp-like shorthand or a local path. Neither is
    // something this http-header mechanism applies to.
    return { url: repo };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    // ssh:// (and any other WHATWG-parseable scheme) authenticates through
    // its own mechanism, not an HTTP header; leave the value untouched.
    return { url: repo };
  }
  if (!url.username && !url.password) {
    // Already credential-free, but still return the WHATWG-normalized form
    // (lowercased scheme/host, etc.) rather than the raw input: the
    // credentialed branch below always normalizes via `url.href`, and
    // `ensureClone`'s cached-origin comparison needs both branches to agree
    // on what "the same URL" looks like for a given http(s) address.
    return { url: url.href };
  }
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  url.username = "";
  url.password = "";
  const credentialFreeUrl = url.href;
  const basic = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
  return {
    url: credentialFreeUrl,
    extraHeaderEnv: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${credentialFreeUrl}.extraheader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    },
  };
}

/**
 * Run git for an operation whose failure output can echo the remote URL (clone
 * and fetch both print it in their errors, and execFile puts the full command
 * line in the error). The thrown error is scrubbed so credentials embedded in
 * the repo URL — or in `extraEnv`'s `Authorization` header value — never
 * reach logs.
 *
 * The raw execFile error is deliberately NOT attached as `cause`: its
 * `message`, `cmd`, and `stderr` carry the credentialed command line verbatim,
 * and Node prints the whole cause chain (enumerable properties included) for
 * any uncaught error — which would leak the exact secret this redaction
 * exists to keep out of logs. The redacted message already contains the
 * command line and git's stderr, and the exit code is copied over, so no
 * diagnostic signal is lost.
 */
async function runGitRedactingRepo(
  args: string[],
  repo: string,
  extraEnv?: Record<string, string>,
): Promise<string> {
  try {
    return await runGit(args, extraEnv);
  } catch (error) {
    const header = extraEnv?.GIT_CONFIG_VALUE_0;
    const redact = (text: string): string => {
      const withoutRepo = text.split(repo).join(redactRepoUrl(repo)).replace(URL_USERINFO, "$1");
      return header ? withoutRepo.split(header).join("[redacted]") : withoutRepo;
    };
    const raw = error instanceof Error ? error.message : String(error);
    const redacted = new Error(redact(raw));
    if (error && typeof error === "object" && "code" in error) {
      (redacted as Error & { code?: unknown }).code = (error as { code?: unknown }).code;
    }
    throw redacted;
  }
}

/**
 * Allow only the transports the docs build needs: `https` and `ssh` URLs (the
 * scp-like `user@host:path` shorthand included) and local filesystem paths.
 * Everything else — notably git's `ext::` remote helper, which turns an
 * env-var-controlled repo value into arbitrary command execution — is refused
 * before git ever sees it.
 */
function assertAllowedRepo(repo: string): void {
  // Anchor the checks below: leading whitespace would let ` ext::…` skirt the
  // helper regex, and a leading `-` reads as a git option at any call site
  // that forgets `--`. Neither is reachable today, but the function's safety
  // should be intrinsic, not dependent on call-site details.
  if (repo === "" || repo.trim() !== repo) {
    throw new Error(
      `@coder/docs-sources: refusing repo "${redactRepoUrl(repo)}": empty, or leading/trailing whitespace`,
    );
  }
  if (repo.startsWith("-")) {
    throw new Error(
      `@coder/docs-sources: refusing repo "${redactRepoUrl(repo)}": a repo may not start with "-"`,
    );
  }
  // git's remote-helper form `<helper>::<address>` (`ext::`, `fd::`, …).
  if (/^[A-Za-z][A-Za-z0-9+.-]*::/.test(repo)) {
    throw new Error(
      `@coder/docs-sources: refusing repo "${redactRepoUrl(repo)}": remote-helper transports are not allowed`,
    );
  }
  const scheme = repo.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\//)?.[1]?.toLowerCase();
  if (scheme && scheme !== "https" && scheme !== "ssh") {
    throw new Error(
      `@coder/docs-sources: refusing repo "${redactRepoUrl(repo)}": scheme "${scheme}:" is not allowed (use https, ssh, or a local path)`,
    );
  }
}

/**
 * Clone `repo` into `cacheDir`, or fetch when a clone of the same origin is
 * already there.
 *
 * WARNING: when `cacheDir` holds anything other than a clone of `repo` — a
 * clone of a different origin, or a `.git`-less leftover — it is recursively
 * DELETED and re-cloned. Callers must pass a directory dedicated to this
 * provider's cache, never a path that can alias user data.
 */
async function ensureClone(repo: string, cacheDir: string): Promise<void> {
  assertAllowedRepo(repo);
  // `url` is `repo` with any http(s) userinfo stripped out: it is what gets
  // cloned, stored as the remote, and compared against a cached origin below,
  // so credentials never reach `.git/config` and a credentialed URL is
  // recognized as the same origin as its credential-free form.
  // `extraHeaderEnv`, when present, carries the stripped credentials as an
  // `Authorization` header supplied per invocation via the environment.
  const { url, extraHeaderEnv } = splitRepoCredentials(repo);
  if (await isDirectory(path.join(cacheDir, ".git"))) {
    const origin = (
      await runGit(["-C", cacheDir, "remote", "get-url", "origin"]).catch(() => "")
    ).trim();
    if (origin === url) {
      // `protocol.ext.allow=never` is pinned per invocation so a tampered
      // clone config can never re-enable the command-execution transport.
      await runGitRedactingRepo(
        [
          "-C",
          cacheDir,
          "-c",
          "protocol.ext.allow=never",
          "fetch",
          "--tags",
          "--prune",
          "--prune-tags",
          "--force",
          "origin",
        ],
        repo,
        extraHeaderEnv,
      );
      return;
    }
    // The cached clone points at a different repo than requested (a provider
    // reconfigured to a fork or mirror while reusing cacheDir). Fetching would
    // serve the old origin's content, so discard the stale clone and re-clone.
  }
  // Discard whatever occupies cacheDir: the different-origin clone above, or a
  // leftover without a `.git` directory (an interrupted clone or cleanup) that
  // would make `git clone` refuse the non-empty destination on every build.
  await rm(cacheDir, { recursive: true, force: true });
  await mkdir(path.dirname(cacheDir), { recursive: true });
  await runGitRedactingRepo(
    ["-c", "protocol.ext.allow=never", "clone", "--", url, cacheDir],
    repo,
    extraHeaderEnv,
  );
}

interface RefCandidate {
  rev: string;
  kind: "branch" | "tag" | "object";
}

/**
 * Resolve a ref to a concrete commit SHA using fully-qualified forms only:
 * `refs/remotes/origin/<ref>` (the remote-tracking branch — a warm clone's
 * local branch is stale because git never fast-forwards a checked-out branch
 * on fetch), then `refs/tags/<ref>`, then — only when the ref is exactly 40
 * hex characters — the object itself. Bare short names are never passed to
 * rev-parse: git's own disambiguation prefers tags over remote-tracking
 * branches, so a pushed tag literally named `origin/main` would hijack the
 * real branch. When two forms resolve to different commits (for example a
 * pushed branch named after a release tag) the ref is genuinely ambiguous and
 * the build fails loudly instead of silently publishing either side's tree.
 */
async function resolveCommit(cacheDir: string, ref: string, repo: string): Promise<string> {
  const candidates: RefCandidate[] = [
    { rev: `refs/remotes/origin/${ref}`, kind: "branch" },
    { rev: `refs/tags/${ref}`, kind: "tag" },
  ];
  if (/^[0-9a-f]{40}$/.test(ref)) {
    candidates.push({ rev: ref, kind: "object" });
  }
  const resolved: { kind: RefCandidate["kind"]; commit: string }[] = [];
  for (const candidate of candidates) {
    const commit = await revParse(cacheDir, candidate.rev);
    if (commit) {
      resolved.push({ kind: candidate.kind, commit });
    }
  }
  const first = resolved[0];
  if (!first) {
    throw new Error(
      `@coder/docs-sources: could not resolve git ref "${ref}" in ${redactRepoUrl(repo)}`,
    );
  }
  if (resolved.some((entry) => entry.commit !== first.commit)) {
    const forms = resolved.map((entry) => `${entry.kind} ${entry.commit.slice(0, 12)}`).join(", ");
    throw new Error(
      `@coder/docs-sources: git ref "${ref}" in ${redactRepoUrl(repo)} is ambiguous (${forms}); rename the conflicting ref or pin a full commit SHA`,
    );
  }
  if (first.kind === "tag") {
    await warnOnMovedTag(cacheDir, repo, ref, first.commit);
  }
  return first.commit;
}

/**
 * Tags pin release docs but are mutable: the `fetch --tags --force` in
 * `ensureClone` silently accepts an upstream tag move, retargeting a "pinned"
 * version with no release. Record the SHA each tag resolved to (in a JSON file
 * under cacheDir) and warn loudly, naming both SHAs, when a previously seen
 * tag now names a different commit. Branches never reach here — they move by
 * design — and the bookkeeping is best-effort: it must never fail a build.
 */
async function warnOnMovedTag(
  cacheDir: string,
  repo: string,
  ref: string,
  commit: string,
): Promise<void> {
  const file = path.join(cacheDir, STATE_DIR, "resolved-tags.json");
  let record: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      record = parsed as Record<string, unknown>;
    }
  } catch {
    // First resolution for this cacheDir, or an unreadable file: start fresh.
  }
  const previous = Object.hasOwn(record, ref) ? record[ref] : undefined;
  if (previous === commit) {
    return;
  }
  if (typeof previous === "string") {
    console.warn(
      `@coder/docs-sources: WARNING: tag "${ref}" in ${redactRepoUrl(repo)} moved from ${previous} to ${commit}; release docs pinned to this tag now build from different content`,
    );
  }
  record[ref] = commit;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`);
  } catch {
    // Best-effort bookkeeping: the resolved commit is still returned.
  }
}

async function revParse(cacheDir: string, rev: string): Promise<string | undefined> {
  try {
    const stdout = await runGit(["-C", cacheDir, "rev-parse", "--verify", `${rev}^{commit}`]);
    const commit = stdout.trim();
    return commit.length > 0 ? commit : undefined;
  } catch {
    // An unresolvable candidate form is an expected probe, not an error; the
    // caller decides whether any form resolved.
    return undefined;
  }
}

/**
 * Best-effort removal of per-commit image dirs left by earlier builds. The
 * provider cannot know when a caller finishes reading a prior build's
 * sourcePaths, so only dirs untouched for `STALE_IMAGE_DIR_MS` — long past any
 * build's lifetime — are removed, and every failure is swallowed. "Untouched"
 * is `mtime`, i.e. last *written*: reading a sourcePath does not refresh it,
 * so the DocImage readability window for a commit that stops being persisted
 * is implicitly `STALE_IMAGE_DIR_MS` after its last persist.
 *
 * Symlinks are never followed: every candidate is `lstat`ed and only real
 * directories are removed, so even a link smuggled into the images root cannot
 * turn the recursive `rm` into a delete outside the cache. (`fs.rm` itself
 * also unlinks rather than follows a symlink, but the invariant should not
 * depend on that.)
 */
async function reapStaleImageDirs(imagesRoot: string, keepCommit: string): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(imagesRoot, { withFileTypes: true });
  } catch {
    return;
  }
  const cutoff = Date.now() - STALE_IMAGE_DIR_MS;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === keepCommit) {
      continue;
    }
    const dir = path.join(imagesRoot, entry.name);
    try {
      // lstat, never stat: a symlink's own age must not delete (or worse,
      // traverse into) whatever it points at.
      const info = await lstat(dir);
      if (info.isDirectory() && info.mtimeMs < cutoff) {
        await rm(dir, { recursive: true, force: true });
      }
    } catch {
      // Best-effort: a dir that cannot be statted or removed is left behind.
    }
  }
}

async function persistImages(
  images: DocImage[],
  destRoot: string,
  limits: { maxFileBytes: number; maxTotalBytes: number },
): Promise<DocImage[]> {
  const persisted: DocImage[] = [];
  let totalBytes = 0;
  for (const image of images) {
    // Re-check sizes at copy time: readDocTree capped what it read, but the
    // copy is a second pass over attacker-influenced bytes.
    const { size } = await stat(image.sourcePath);
    if (size > limits.maxFileBytes) {
      throw new Error(
        `@coder/docs-sources: image ${image.path} is ${size} bytes, over the ${limits.maxFileBytes}-byte per-file limit`,
      );
    }
    totalBytes += size;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Error(
        `@coder/docs-sources: persisted images exceed the ${limits.maxTotalBytes}-byte aggregate limit at ${image.path}`,
      );
    }
    const dest = path.join(destRoot, image.path.replace(/^\/+/, ""));
    await mkdir(path.dirname(dest), { recursive: true });
    // Copy atomically (temp + rename) so a concurrent build persisting the
    // same commit never lets a reader observe a truncated file.
    const tmp = `${dest}.tmp-${randomUUID()}`;
    await cp(image.sourcePath, tmp);
    await rename(tmp, dest);
    persisted.push({ ...image, sourcePath: dest });
  }
  return persisted;
}

/**
 * `extraEnv` layers additional env vars (notably the `GIT_CONFIG_COUNT` /
 * `GIT_CONFIG_KEY_0` / `GIT_CONFIG_VALUE_0` triple `splitRepoCredentials`
 * returns) over the current process's environment for this one invocation
 * only — nothing here is ever written to a config file on disk.
 */
async function runGit(args: string[], extraEnv?: Record<string, string>): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    maxBuffer: 256 * 1024 * 1024,
    ...(extraEnv ? { env: { ...process.env, ...extraEnv } } : {}),
  });
  return stdout;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}
