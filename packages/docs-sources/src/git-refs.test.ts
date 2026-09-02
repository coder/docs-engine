import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  lstat,
  lutimes,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { inspect, promisify } from "node:util";
import type { DocVersion } from "@coder/docs-config";
import {
  createGitRefsProvider,
  createGitRefsProviderFromContent,
  redactRepoUrl,
} from "./git-refs.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

async function gitOut(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

/** Run `op` with console.warn captured, returning the captured lines. */
async function captureWarnings(op: () => Promise<void>): Promise<string[]> {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    await op();
  } finally {
    console.warn = original;
  }
  return warnings;
}

let tmp: string;
let repo: string;
let cacheDir: string;

async function commitDocs(readme: string): Promise<void> {
  await mkdir(path.join(repo, "docs"), { recursive: true });
  await writeFile(
    path.join(repo, "docs", "manifest.json"),
    JSON.stringify({ versions: ["main"], routes: [{ title: "Home", path: "./README.md" }] }),
  );
  await writeFile(path.join(repo, "docs", "README.md"), readme);
  await mkdir(path.join(repo, "docs", "images"), { recursive: true });
  await writeFile(path.join(repo, "docs", "images", "logo.svg"), "<svg>fixture</svg>");
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "docs"]);
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "docs-sources-git-"));
  repo = path.join(tmp, "content");
  cacheDir = path.join(tmp, "cache");
  await mkdir(repo, { recursive: true });
  await git(repo, ["init", "-b", "main"]);
  await git(repo, ["config", "user.email", "test@example.com"]);
  await git(repo, ["config", "user.name", "Test"]);
  await git(repo, ["config", "commit.gpgsign", "false"]);
  await commitDocs("# v1\n");
  await git(repo, ["tag", "v1.0.0"]);
  await git(repo, ["checkout", "-b", "preview"]);
  await commitDocs("# preview\n");
  await git(repo, ["checkout", "main"]);
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const versions: DocVersion[] = [
  { id: "1.0", label: "1.0.0", ref: "v1.0.0", latest: true },
  { id: "preview", label: "Preview", ref: "preview", hidden: true },
];

test("createGitRefsProvider lists the configured versions", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  assert.deepEqual(await provider.listVersions(), versions);
});

test("createGitRefsProvider loads a tag ref into a raw DocSource", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  const source = await provider.loadVersion(versions[0] as DocVersion);
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");
  assert.equal(source.manifest.routes[0]?.title, "Home");
});

test("createGitRefsProvider loads a branch ref from the same clone", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  await provider.loadVersion(versions[0] as DocVersion);
  const source = await provider.loadVersion(versions[1] as DocVersion);
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# preview\n");
});

test("createGitRefsProvider returns image sourcePaths that outlive the load", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  const source = await provider.loadVersion(versions[0] as DocVersion);
  const image = source.images.find((i) => i.path === "/images/logo.svg");
  assert.ok(image, "expected the fixture image in the DocSource");
  // The detached worktree is disposed before loadVersion resolves; the DocImage
  // contract says sourcePath is read at build time, so the bytes must survive.
  assert.equal(await readFile(image.sourcePath, "utf8"), "<svg>fixture</svg>");
});

test("createGitRefsProvider rejects an unresolvable ref", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  await assert.rejects(() => provider.loadVersion({ id: "x", label: "X", ref: "does-not-exist" }));
});

test("createGitRefsProvider serves the fresh default branch on a warm cache", async () => {
  const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
  // First build clones the repo; local `main` and `origin/main` both point here.
  const first = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  const before = await first.loadVersion(mainVersion);
  assert.equal(before.files.find((file) => file.path === "README.md")?.content, "# v1\n");

  // Upstream advances the default branch after the clone. A second build reuses
  // cacheDir and fetches, which updates `origin/main` but not the stale local
  // `main`, so resolution must prefer the remote-tracking ref.
  await commitDocs("# v2\n");
  const second = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  const after = await second.loadVersion(mainVersion);
  assert.equal(after.files.find((file) => file.path === "README.md")?.content, "# v2\n");
});

test("createGitRefsProvider survives an upstream tag move on a warm cache", async () => {
  // First build clones with tag v1.0.0 pointing at the v1 commit.
  const first = createGitRefsProvider({ repo, versions, cacheDir });
  await first.loadVersion(versions[0] as DocVersion);

  // Upstream re-tags the release: advance the branch and move the tag onto it.
  await commitDocs("# v1.1\n");
  await git(repo, ["tag", "-f", "v1.0.0"]);

  // A second build reuses cacheDir. The fetch must not reject on the moved tag
  // and brick versions whose refs never moved.
  const second = createGitRefsProvider({ repo, versions, cacheDir });
  const preview = await second.loadVersion(versions[1] as DocVersion);
  assert.equal(preview.files.find((file) => file.path === "README.md")?.content, "# preview\n");
  const moved = await second.loadVersion(versions[0] as DocVersion);
  assert.equal(moved.files.find((file) => file.path === "README.md")?.content, "# v1.1\n");
});

test("createGitRefsProvider re-clones when the cached repo's origin changed", async () => {
  const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
  // First build clones the original repo into cacheDir.
  const first = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  const a = await first.loadVersion(mainVersion);
  assert.equal(a.files.find((file) => file.path === "README.md")?.content, "# v1\n");

  // A different content repo, same ref, different content.
  const repoB = path.join(tmp, "content-b");
  await mkdir(path.join(repoB, "docs"), { recursive: true });
  await git(repoB, ["init", "-b", "main"]);
  await git(repoB, ["config", "user.email", "test@example.com"]);
  await git(repoB, ["config", "user.name", "Test"]);
  await git(repoB, ["config", "commit.gpgsign", "false"]);
  await writeFile(
    path.join(repoB, "docs", "manifest.json"),
    JSON.stringify({ versions: ["main"], routes: [{ title: "Home", path: "./README.md" }] }),
  );
  await writeFile(path.join(repoB, "docs", "README.md"), "# from repo B\n");
  await git(repoB, ["add", "-A"]);
  await git(repoB, ["commit", "-m", "docs"]);

  // Reconfigure the provider to repoB but reuse the same cacheDir: it must serve
  // repoB's content, not the stale clone of the original repo.
  const second = createGitRefsProvider({ repo: repoB, versions: [mainVersion], cacheDir });
  const b = await second.loadVersion(mainVersion);
  assert.equal(b.files.find((file) => file.path === "README.md")?.content, "# from repo B\n");
});

async function commitVersionsJson(content: string): Promise<void> {
  await mkdir(path.join(repo, "docs"), { recursive: true });
  await writeFile(path.join(repo, "docs", "versions.json"), content);
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "versions"]);
}

test("createGitRefsProviderFromContent lists the versions from the default branch's versions.json", async () => {
  await commitVersionsJson(JSON.stringify(versions));
  const provider = createGitRefsProviderFromContent({ repo, cacheDir });
  assert.deepEqual(await provider.listVersions(), versions);
});

test("createGitRefsProviderFromContent loads a listed version", async () => {
  await commitVersionsJson(JSON.stringify(versions));
  const provider = createGitRefsProviderFromContent({ repo, cacheDir });
  const [first] = await provider.listVersions();
  const source = await provider.loadVersion(first as DocVersion);
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");
});

test("createGitRefsProviderFromContent reads the file named by versionsFile", async () => {
  await writeFile(path.join(repo, "releases.json"), JSON.stringify(versions));
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "versions"]);
  const provider = createGitRefsProviderFromContent({
    repo,
    cacheDir,
    versionsFile: "releases.json",
  });
  assert.deepEqual(await provider.listVersions(), versions);
});

test("createGitRefsProviderFromContent rejects when versions.json is missing", async () => {
  const provider = createGitRefsProviderFromContent({ repo, cacheDir });
  await assert.rejects(provider.listVersions(), /docs\/versions\.json.*main/s);
});

test("createGitRefsProviderFromContent rejects malformed JSON, naming the path and ref", async () => {
  await commitVersionsJson("{ not json");
  const provider = createGitRefsProviderFromContent({ repo, cacheDir });
  await assert.rejects(provider.listVersions(), /docs\/versions\.json.*main/s);
});

test("createGitRefsProviderFromContent rejects a version list that violates the schema", async () => {
  const twoLatest = versions.map((version) => ({ ...version, latest: true }));
  await commitVersionsJson(JSON.stringify(twoLatest));
  const provider = createGitRefsProviderFromContent({ repo, cacheDir });
  await assert.rejects(provider.listVersions(), /docs\/versions\.json.*latest/s);
});

test("createGitRefsProvider resolves a branch even when a tag is literally named origin/<branch>", async () => {
  // Git's own disambiguation of the bare name `origin/main` prefers
  // refs/tags/origin/main over refs/remotes/origin/main, so a pushed tag with
  // that literal name would silently hijack the real branch. Fully-qualified
  // resolution must serve the branch's content.
  await git(repo, ["tag", "origin/main", "preview"]);
  const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
  const provider = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  const source = await provider.loadVersion(mainVersion);
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");
});

test("createGitRefsProvider rejects a ref named by both a branch and a tag as ambiguous", async () => {
  // A pushed branch named after a release tag (e.g. `v2.37.0`) would otherwise
  // shadow the tag and publish an unreviewed tree as the pinned release docs.
  // Neither side may win silently: the build must fail loudly.
  await git(repo, ["branch", "v1.0.0", "preview"]);
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  await assert.rejects(() => provider.loadVersion(versions[0] as DocVersion), /ambiguous/);
});

test("createGitRefsProvider resolves a full 40-hex commit SHA ref", async () => {
  const sha = await gitOut(repo, ["rev-parse", "main"]);
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  const source = await provider.loadVersion({ id: "pinned", label: "Pinned", ref: sha });
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");
});

test("createGitRefsProvider recovers from a cacheDir left without a .git directory", async () => {
  // An interrupted clone or cleanup can leave a non-empty cacheDir with no
  // .git; `git clone` refuses a non-empty destination, so without the discard
  // every later build is bricked.
  await mkdir(cacheDir, { recursive: true });
  await writeFile(path.join(cacheDir, "leftover.txt"), "interrupted cleanup");
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  const source = await provider.loadVersion(versions[0] as DocVersion);
  assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");
});

test("createGitRefsProvider refuses git's remote-helper transports", async () => {
  const provider = createGitRefsProvider({ repo: "ext::sh -c date", versions, cacheDir });
  await assert.rejects(() => provider.loadVersion(versions[0] as DocVersion), /refusing repo/);
});

test("createGitRefsProvider refuses non-allowlisted URL schemes and redacts credentials", async () => {
  const provider = createGitRefsProvider({
    repo: "git://user:hunter2@example.com/x.git",
    versions,
    cacheDir,
  });
  await assert.rejects(
    () => provider.loadVersion(versions[0] as DocVersion),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /refusing repo/);
      assert.ok(!error.message.includes("hunter2"), "credentials must not reach the message");
      return true;
    },
  );
});

test("createGitRefsProvider refuses file:// URLs (plain local paths are the supported form)", async () => {
  const provider = createGitRefsProvider({ repo: `file://${repo}`, versions, cacheDir });
  await assert.rejects(() => provider.loadVersion(versions[0] as DocVersion), /refusing repo/);
});

test("createGitRefsProvider redacts credentials everywhere on a failed clone's error", async () => {
  // A clone against a credentialed URL that fails after git runs (nothing
  // listens on 127.0.0.1:1, so no DNS and a fast connection failure). The
  // execFile error's message/cmd/stderr all carry the credentialed command
  // line; neither sync script catches top-level errors, so Node prints the
  // full error — cause chain and enumerable properties included — for an
  // uncaught rejection. The credential must not survive anywhere util.inspect
  // (what Node's uncaught-error dump renders) can see.
  const provider = createGitRefsProvider({
    repo: "https://user:hunter2token@127.0.0.1:1/x.git",
    versions,
    cacheDir,
  });
  await assert.rejects(
    () => provider.loadVersion(versions[0] as DocVersion),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      const printed = inspect(error, { depth: Number.POSITIVE_INFINITY, getters: true, showHidden: true });
      assert.ok(
        !printed.includes("hunter2token"),
        `credential leaked into the printed error:\n${printed}`,
      );
      assert.ok(
        printed.includes("https://127.0.0.1:1/x.git"),
        "expected the redacted URL to remain for diagnostics",
      );
      return true;
    },
  );
});

test("redactRepoUrl strips URL userinfo and leaves other repo values alone", () => {
  assert.equal(
    redactRepoUrl("https://x-access-token:ghp_secret@github.com/coder/coder.git"),
    "https://github.com/coder/coder.git",
  );
  assert.equal(
    redactRepoUrl("ssh://git@github.com/coder/coder.git"),
    "ssh://github.com/coder/coder.git",
  );
  assert.equal(redactRepoUrl("git@github.com:coder/coder.git"), "github.com:coder/coder.git");
  assert.equal(redactRepoUrl("/home/user/git/coder"), "/home/user/git/coder");
  assert.equal(
    redactRepoUrl("https://github.com/coder/coder.git"),
    "https://github.com/coder/coder.git",
  );
});

test("createGitRefsProvider warns loudly when a previously seen tag resolves to a different SHA", async () => {
  const first = createGitRefsProvider({ repo, versions, cacheDir });
  await first.loadVersion(versions[0] as DocVersion);
  const before = await gitOut(repo, ["rev-parse", "v1.0.0^{commit}"]);

  // Upstream force-moves the release tag onto new content.
  await commitDocs("# v1.1\n");
  await git(repo, ["tag", "-f", "v1.0.0"]);
  const after = await gitOut(repo, ["rev-parse", "v1.0.0^{commit}"]);

  const warnings = await captureWarnings(async () => {
    const second = createGitRefsProvider({ repo, versions, cacheDir });
    await second.loadVersion(versions[0] as DocVersion);
  });
  const warning = warnings.find((line) => line.includes('tag "v1.0.0"'));
  assert.ok(warning, "expected a warning naming the moved tag");
  assert.ok(warning.includes(before), "expected the warning to name the previous SHA");
  assert.ok(warning.includes(after), "expected the warning to name the new SHA");
});

test("createGitRefsProvider does not warn when a branch moves (branches move by design)", async () => {
  const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
  const first = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  await first.loadVersion(mainVersion);

  await commitDocs("# v2\n");
  const warnings = await captureWarnings(async () => {
    const second = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
    await second.loadVersion(mainVersion);
  });
  assert.deepEqual(
    warnings.filter((line) => line.includes("moved from")),
    [],
  );
});

test("createGitRefsProvider persists image bytes under the clone's .git state dir", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  const source = await provider.loadVersion(versions[0] as DocVersion);
  const image = source.images.find((i) => i.path === "/images/logo.svg");
  assert.ok(image, "expected the fixture image in the DocSource");
  // Under `.git` specifically: everywhere else in cacheDir is the clone's
  // working tree, i.e. a path the content repo's default branch controls.
  assert.ok(
    image.sourcePath.startsWith(path.join(cacheDir, ".git", "docs-sources") + path.sep),
    `expected ${image.sourcePath} under the provider's .git state dir`,
  );
});

test("createGitRefsProvider reaps stale per-commit image dirs", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  await provider.loadVersion(versions[0] as DocVersion);

  // A leftover per-commit dir from a long-gone build, aged past the reap
  // threshold; the fresh dir the load above created must survive.
  const imagesRoot = path.join(cacheDir, ".git", "docs-sources", "images");
  const stale = path.join(imagesRoot, "0".repeat(40));
  await mkdir(stale, { recursive: true });
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await utimes(stale, twoDaysAgo, twoDaysAgo);

  const fresh = await provider.loadVersion(versions[1] as DocVersion);
  await assert.rejects(() => stat(stale), "expected the stale per-commit dir to be reaped");
  const image = fresh.images.find((i) => i.path === "/images/logo.svg");
  assert.ok(image, "expected the fixture image in the DocSource");
  assert.equal(await readFile(image.sourcePath, "utf8"), "<svg>fixture</svg>");
});

test("a symlink committed at .docs-sources cannot redirect the provider's state or its reap", async () => {
  // The reported bypass: cacheDir is the clone's working tree, so a symlink
  // committed at the provider's old state path (`.docs-sources`) on the content
  // repo's default branch gets checked out into cacheDir. If the state lived
  // there, the stale-image reap's recursive rm would run inside the symlink's
  // target — a content-controlled arbitrary delete. The state must live where
  // git never checks anything out, and the rm must never escape the cache.
  const victim = path.join(tmp, "victim");
  const staleDir = path.join(victim, "images", "a".repeat(40));
  await mkdir(staleDir, { recursive: true });
  const precious = path.join(staleDir, "precious.txt");
  await writeFile(precious, "must survive");
  // Aged past the reap threshold: if the reap ran under the victim, this dir
  // would be recursively deleted.
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await utimes(staleDir, twoDaysAgo, twoDaysAgo);

  await symlink(victim, path.join(repo, ".docs-sources"));
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "plant a .docs-sources symlink"]);

  const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
  const provider = createGitRefsProvider({ repo, versions: [mainVersion], cacheDir });
  const source = await provider.loadVersion(mainVersion);
  assert.ok(source.files.length > 0, "expected the load itself to succeed");

  // The hostile symlink really was checked out into cacheDir…
  const planted = await lstat(path.join(cacheDir, ".docs-sources"));
  assert.ok(planted.isSymbolicLink(), "expected the committed symlink in the checkout");
  // …and nothing traversed it: the aged victim dir survived the reap intact,
  // and no provider state (worktrees/, resolved-tags.json) was written there.
  assert.equal(await readFile(precious, "utf8"), "must survive");
  assert.deepEqual(await readdir(victim), ["images"]);
});

test("the stale-image reap never follows a symlink planted in the images root", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir });
  await provider.loadVersion(versions[0] as DocVersion);

  const victim = path.join(tmp, "victim-images");
  await mkdir(victim, { recursive: true });
  const precious = path.join(victim, "precious.txt");
  await writeFile(precious, "must survive");

  // A symlink swapped into the images root, aged past the reap threshold —
  // the TOCTOU shape: it must be skipped (lstat), never followed and rm'd.
  const imagesRoot = path.join(cacheDir, ".git", "docs-sources", "images");
  const link = path.join(imagesRoot, "b".repeat(40));
  await symlink(victim, link);
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await lutimes(link, twoDaysAgo, twoDaysAgo);
  await utimes(victim, twoDaysAgo, twoDaysAgo);

  await provider.loadVersion(versions[1] as DocVersion);
  assert.equal(await readFile(precious, "utf8"), "must survive");
});

test("createGitRefsProvider refuses empty, whitespace-anchored, and dash-prefixed repo values", async () => {
  for (const bad of ["", " ext::sh -c date", "-upload-pack=date"]) {
    const provider = createGitRefsProvider({ repo: bad, versions, cacheDir });
    await assert.rejects(() => provider.loadVersion(versions[0] as DocVersion), /refusing repo/);
  }
});

test("createGitRefsProviderFromContent rejects an oversized versions.json before reading it", async () => {
  await commitVersionsJson(JSON.stringify(versions));
  const provider = createGitRefsProviderFromContent({ repo, cacheDir, maxFileBytes: 16 });
  await assert.rejects(provider.listVersions(), /versions\.json.*per-file limit/s);
});

test("createGitRefsProvider forwards size caps to the tree read", async () => {
  const provider = createGitRefsProvider({ repo, versions, cacheDir, maxFileBytes: 4 });
  await assert.rejects(() => provider.loadVersion(versions[0] as DocVersion), /per-file limit/);
});

test("createGitRefsProviderFromContent serves the fresh versions.json on a warm cache", async () => {
  await commitVersionsJson(JSON.stringify([versions[0]]));
  // First build clones the repo; local `main` and `origin/main` both point here.
  const first = createGitRefsProviderFromContent({ repo, cacheDir });
  assert.deepEqual(await first.listVersions(), [versions[0]]);

  // Upstream advances the default branch with a new version list. A second
  // build reuses cacheDir and fetches, which updates `origin/main` but not the
  // stale local `main`, so the read must come from the remote-tracking ref.
  await commitVersionsJson(JSON.stringify(versions));
  const second = createGitRefsProviderFromContent({ repo, cacheDir });
  assert.deepEqual(await second.listVersions(), versions);
});
