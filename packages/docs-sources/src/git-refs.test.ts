import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { promisify } from "node:util";
import type { DocVersion } from "@coder/docs-config";
import { createGitRefsProvider, createGitRefsProviderFromContent } from "./git-refs.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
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
