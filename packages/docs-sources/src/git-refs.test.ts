import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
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
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { inspect, promisify } from "node:util";
import type { DocVersion } from "@coder/docs-config";
import {
  createGitRefsProvider,
  createGitRefsProviderFromContent,
  redactRepoUrl,
  splitRepoCredentials,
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

/**
 * Whether the system `openssl` binary is on `PATH`. The HTTPS integration
 * tests below need it to mint a throwaway self-signed cert; probed once at
 * module load (rather than per test) so every test that needs it shares one
 * answer and one skip message.
 */
async function hasOpenssl(): Promise<boolean> {
  try {
    await execFileAsync("openssl", ["version"]);
    return true;
  } catch {
    return false;
  }
}
const opensslAvailable = await hasOpenssl();
const opensslSkipReason = "openssl is not on PATH; skipping HTTPS integration test";
if (!opensslAvailable) {
  console.warn(`@coder/docs-sources: ${opensslSkipReason}`);
}

/**
 * Generate a throwaway self-signed cert (via the system `openssl`, valid for
 * one day) so `startDumbHttpsServer` can serve real TLS: the `extraHeaderEnv`
 * mechanism under test is `https`-only, so exercising it for real needs a real
 * `https://` clone, not just an `http://` one.
 */
async function generateSelfSignedCert(dir: string): Promise<{ keyPath: string; certPath: string }> {
  const keyPath = path.join(dir, "server.key");
  const certPath = path.join(dir, "server.crt");
  await execFileAsync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-keyout",
    keyPath,
    "-out",
    certPath,
    "-days",
    "1",
    "-nodes",
    "-subj",
    "/CN=127.0.0.1",
  ]);
  return { keyPath, certPath };
}

/**
 * A minimal git "dumb HTTP" server: git's dumb protocol is just a series of
 * plain GETs against the raw contents of `.git` (after `git update-server-info`
 * has written its lookup tables), so a static file server is enough to drive a
 * real clone/fetch over a real (loopback) HTTPS connection — letting tests
 * observe the actual `Authorization` header git sends, not just the argument
 * list a mock would be handed. The cert is self-signed, so callers must run
 * git with `GIT_SSL_NO_VERIFY` set.
 */
async function startDumbHttpsServer(
  gitRepoDir: string,
  options: { unauthorized?: boolean } = {},
): Promise<{
  url: string;
  authorizations: (string | undefined)[];
  close: () => Promise<void>;
}> {
  const authorizations: (string | undefined)[] = [];
  const gitDir = path.join(gitRepoDir, ".git");
  const prefix = "/content.git/";
  const certDir = await mkdtemp(path.join(os.tmpdir(), "docs-sources-cert-"));
  let key: Buffer;
  let cert: Buffer;
  try {
    const { keyPath, certPath } = await generateSelfSignedCert(certDir);
    [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
  } catch (error) {
    // Without this, a `generateSelfSignedCert` failure (for example openssl
    // missing) leaks the `docs-sources-cert-*` mkdtemp dir.
    await rm(certDir, { recursive: true, force: true });
    throw error;
  }
  const server = https.createServer({ key, cert }, (req, res) => {
    authorizations.push(req.headers.authorization);
    if (options.unauthorized) {
      res.writeHead(401);
      res.end();
      return;
    }
    const reqUrl = new URL(req.url ?? "/", "https://localhost");
    if (!reqUrl.pathname.startsWith(prefix)) {
      res.writeHead(404);
      res.end();
      return;
    }
    readFile(path.join(gitDir, reqUrl.pathname.slice(prefix.length)))
      .then((data) => {
        res.writeHead(200);
        res.end(data);
      })
      .catch(() => {
        res.writeHead(404);
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `https://127.0.0.1:${port}${prefix.slice(0, -1)}`,
    authorizations,
    close: () =>
      new Promise<void>((resolve) => server.close(() => resolve())).then(() =>
        rm(certDir, { recursive: true, force: true }),
      ),
  };
}

/** Run `op` with `GIT_SSL_NO_VERIFY` set, for tests driving a self-signed local server. */
async function withGitSslNoVerify(op: () => Promise<void>): Promise<void> {
  const previous = process.env.GIT_SSL_NO_VERIFY;
  process.env.GIT_SSL_NO_VERIFY = "true";
  try {
    await op();
  } finally {
    if (previous === undefined) {
      // Unlike a plain object, assigning `undefined` to process.env stores the
      // literal string "undefined" rather than unsetting the var, so `delete`
      // is required here for correctness, not just style.
      delete process.env.GIT_SSL_NO_VERIFY;
    } else {
      process.env.GIT_SSL_NO_VERIFY = previous;
    }
  }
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

test("createGitRefsProvider dates each version's files from that ref's own history", async () => {
  const later = "2030-01-01T00:00:00Z";
  await git(repo, ["checkout", "-q", "preview"]);
  await writeFile(path.join(repo, "docs", "README.md"), "# preview, edited\n");
  await execFileAsync("git", ["commit", "-q", "-am", "edit"], {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later },
  });
  await git(repo, ["checkout", "-q", "main"]);
  const provider = createGitRefsProvider({ repo, versions, cacheDir, lastModified: true });
  const tagged = await provider.loadVersion(versions[0] as DocVersion);
  const tagDate = await gitOut(repo, ["log", "-1", "--format=%cI", "v1.0.0", "--", "docs"]);
  assert.equal(tagged.lastModified?.get("README.md"), tagDate);
  assert.notEqual(tagDate, later);
  const preview = await provider.loadVersion(versions[1] as DocVersion);
  // Only the doc files the source holds are dated, not the manifest or images.
  assert.deepEqual(preview.lastModified, new Map([["README.md", later]]));
  const undated = createGitRefsProvider({ repo, versions, cacheDir });
  assert.equal((await undated.loadVersion(versions[0] as DocVersion)).lastModified, undefined);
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

test("createGitRefsProvider applies each version's manifest policy", async () => {
  await writeFile(
    path.join(repo, "docs", "manifest.json"),
    JSON.stringify({
      versions: ["main"],
      routes: [{ title: "Home", path: "./index.md" }, { path: "./untitled.md" }],
    }),
  );
  await git(repo, ["commit", "-am", "broken manifest"]);
  await git(repo, ["tag", "v0.9.0"]);
  const historical: DocVersion = { id: "0.9", label: "0.9.0", ref: "v0.9.0" };
  const living: DocVersion = { id: "0.9-live", label: "0.9.0", ref: "v0.9.0", latest: true };
  const provider = createGitRefsProvider({ repo, versions: [living, historical], cacheDir });
  const source = await provider.loadVersion(historical);
  assert.deepEqual(source.manifest.routes, [{ title: "Home", path: "./index.md" }]);
  assert.deepEqual(
    source.manifestIssues?.map((issue) => issue.path),
    ["routes[1].title"],
  );
  await assert.rejects(() => provider.loadVersion(living), /invalid manifest\.json/);
});

test("createGitRefsProvider reads the API document from each version's own commit", async () => {
  await git(repo, ["checkout", "-q", "preview"]);
  await mkdir(path.join(repo, "coderd", "apidoc"), { recursive: true });
  await writeFile(path.join(repo, "coderd", "apidoc", "swagger.json"), '{"swagger":"2.0"}');
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "swagger"]);
  await git(repo, ["checkout", "-q", "main"]);
  const provider = createGitRefsProvider({
    repo,
    versions,
    cacheDir,
    apiDocument: "coderd/apidoc/swagger.json",
  });
  assert.deepEqual((await provider.loadVersion(versions[1] as DocVersion)).apiDocument, {
    swagger: "2.0",
  });
  const tagged = await provider.loadVersion(versions[0] as DocVersion);
  assert.equal("apiDocument" in tagged, false);
  const unasked = createGitRefsProvider({ repo, versions, cacheDir });
  assert.equal("apiDocument" in (await unasked.loadVersion(versions[1] as DocVersion)), false);
});

test("createGitRefsProvider reads the API document's history on each version's own line", async () => {
  const later = "2030-01-01T00:00:00Z";
  const swagger = path.join(repo, "coderd", "apidoc", "swagger.json");
  await git(repo, ["checkout", "-q", "preview"]);
  await mkdir(path.dirname(swagger), { recursive: true });
  await writeFile(swagger, '{"v":1}');
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-q", "-m", "swagger"]);
  await writeFile(swagger, '{"v":2}');
  await execFileAsync("git", ["commit", "-q", "-am", "edit swagger"], {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later },
  });
  await git(repo, ["checkout", "-q", "main"]);
  const options = { repo, versions, cacheDir, apiDocument: "coderd/apidoc/swagger.json" };

  const source = await createGitRefsProvider({ ...options, lastModified: true }).loadVersion(
    versions[1] as DocVersion,
  );
  const history = source.apiDocumentHistory;
  assert.equal(history?.revisions.length, 2);
  assert.equal(history?.revisions[0]?.date, later);
  assert.equal(history?.complete, true);
  // The worktree is gone by now; the blobs are read from the shared clone.
  assert.deepEqual(await history?.read(history.revisions.map(({ blob }) => blob ?? "")), [
    '{"v":2}',
    '{"v":1}',
  ]);
  const undated = await createGitRefsProvider(options).loadVersion(versions[1] as DocVersion);
  assert.equal(undated.apiDocumentHistory, undefined);
});

test("createGitRefsProvider refuses a committed symlink as the API document", async () => {
  const secret = path.join(tmp, "secret.json");
  await writeFile(secret, '{"secret":"do-not-leak"}');
  await mkdir(path.join(repo, "coderd", "apidoc"), { recursive: true });
  await symlink(secret, path.join(repo, "coderd", "apidoc", "swagger.json"));
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "symlinked swagger"]);
  const main: DocVersion = { id: "main", label: "main", ref: "main" };
  const provider = createGitRefsProvider({
    repo,
    versions: [main],
    cacheDir,
    apiDocument: "coderd/apidoc/swagger.json",
  });
  await assert.rejects(provider.loadVersion(main), (error: Error) => {
    assert.match(error.message, /symbolic link/);
    assert.doesNotMatch(error.message, /do-not-leak/);
    return true;
  });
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
      const printed = inspect(error, {
        depth: Number.POSITIVE_INFINITY,
        getters: true,
        showHidden: true,
      });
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

test("splitRepoCredentials extracts http(s) userinfo into a Basic auth header", () => {
  const { url, extraHeaderEnv } = splitRepoCredentials(
    "https://x-access-token:ghp_secret@github.com/coder/coder.git",
  );
  assert.equal(url, "https://github.com/coder/coder.git");
  assert.deepEqual(extraHeaderEnv, {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/coder/coder.git.extraheader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from("x-access-token:ghp_secret").toString("base64")}`,
  });
});

test("splitRepoCredentials passes through values with nothing to split (no header, url unchanged)", () => {
  for (const value of [
    "https://github.com/coder/coder.git", // credential-free https
    "ssh://git@github.com/coder/coder.git", // ssh carries its own auth, not an HTTP header
    "git@github.com:coder/coder.git", // scp-like shorthand
    "/home/user/git/coder", // local path
  ]) {
    assert.deepEqual(splitRepoCredentials(value), { url: value });
  }
});

test(
  "credentials in an https repo URL are sent per request and never written to the clone's config",
  { skip: opensslAvailable ? false : opensslSkipReason },
  async () => {
    await git(repo, ["update-server-info"]);
    const server = await startDumbHttpsServer(repo);
    try {
      await withGitSslNoVerify(async () => {
        const credentialedUrl = server.url.replace(
          "https://",
          "https://x-access-token:sekrit-token@",
        );
        const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
        const provider = createGitRefsProvider({
          repo: credentialedUrl,
          versions: [mainVersion],
          cacheDir,
        });

        const source = await provider.loadVersion(mainVersion);
        assert.equal(source.files.find((file) => file.path === "README.md")?.content, "# v1\n");

        assert.ok(
          server.authorizations.length > 0 &&
            server.authorizations.every((value) => value !== undefined),
          "expected the clone to send an Authorization header on every request",
        );
        const expectedHeader = `Basic ${Buffer.from("x-access-token:sekrit-token").toString("base64")}`;
        assert.ok(
          server.authorizations.every((value) => value === expectedHeader),
          "expected every observed Authorization header to carry the configured credentials",
        );

        const config = await readFile(path.join(cacheDir, ".git", "config"), "utf8");
        assert.ok(
          !config.includes("sekrit-token"),
          `expected no credential in .git/config:\n${config}`,
        );
        assert.ok(
          !config.toLowerCase().includes("authorization"),
          `expected no Authorization header persisted in .git/config:\n${config}`,
        );
        assert.ok(
          config.includes(server.url),
          "expected the credential-free URL stored as the remote",
        );
      });
    } finally {
      await server.close();
    }
  },
);

test(
  "createGitRefsProvider treats the same https origin as unchanged whether or not the URL carries credentials",
  { skip: opensslAvailable ? false : opensslSkipReason },
  async () => {
    await git(repo, ["update-server-info"]);
    const server = await startDumbHttpsServer(repo);
    try {
      await withGitSslNoVerify(async () => {
        const credentialedUrl = server.url.replace(
          "https://",
          "https://x-access-token:sekrit-token@",
        );
        const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };

        const first = createGitRefsProvider({
          repo: credentialedUrl,
          versions: [mainVersion],
          cacheDir,
        });
        await first.loadVersion(mainVersion);

        // `ensureClone` discards and re-clones cacheDir wholesale when it thinks
        // the requested origin changed. Plant a sentinel in the provider's state
        // dir so a wrongful re-clone (treating the credential-free URL below as a
        // different origin) is caught even if the content happened to look right.
        const sentinel = path.join(cacheDir, ".git", "docs-sources", "sentinel.txt");
        await mkdir(path.dirname(sentinel), { recursive: true });
        await writeFile(sentinel, "still here");

        await commitDocs("# v2\n");
        await git(repo, ["update-server-info"]);

        const second = createGitRefsProvider({
          repo: server.url,
          versions: [mainVersion],
          cacheDir,
        });
        const after = await second.loadVersion(mainVersion);

        assert.equal(after.files.find((file) => file.path === "README.md")?.content, "# v2\n");
        assert.equal(await readFile(sentinel, "utf8"), "still here");
      });
    } finally {
      await server.close();
    }
  },
);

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

test(
  "createGitRefsProviderFromContent sends the Authorization header on the ls-remote request used to resolve the default branch",
  { skip: opensslAvailable ? false : opensslSkipReason },
  async () => {
    await commitVersionsJson(JSON.stringify(versions));
    await git(repo, ["update-server-info"]);
    const server = await startDumbHttpsServer(repo);
    try {
      await withGitSslNoVerify(async () => {
        const credentialedUrl = server.url.replace(
          "https://",
          "https://x-access-token:sekrit-token@",
        );
        const provider = createGitRefsProviderFromContent({ repo: credentialedUrl, cacheDir });

        // Clone first via loadVersion, whose ref resolution never leaves the
        // local clone: this isolates the requests counted below to
        // resolveDefaultBranch's `ls-remote`, called only by listVersions.
        const mainVersion: DocVersion = { id: "main", label: "main", ref: "main" };
        await provider.loadVersion(mainVersion);
        const beforeLsRemote = server.authorizations.length;

        const list = await provider.listVersions();
        assert.deepEqual(list, versions);

        assert.ok(
          server.authorizations.length > beforeLsRemote,
          "expected listVersions's ls-remote to make at least one new request to the server",
        );
        const expectedHeader = `Basic ${Buffer.from("x-access-token:sekrit-token").toString("base64")}`;
        assert.ok(
          server.authorizations.slice(beforeLsRemote).every((value) => value === expectedHeader),
          "expected the ls-remote request(s) to carry the configured Authorization header",
        );
      });
    } finally {
      await server.close();
    }
  },
);

test(
  "createGitRefsProviderFromContent never leaks credentials when the server rejects every request",
  { skip: opensslAvailable ? false : opensslSkipReason },
  async () => {
    // The dumb-HTTP clone is the first network call this flow makes, so a
    // server that rejects everything fails there before resolveDefaultBranch's
    // `ls-remote` ever runs — and that call's own error handling
    // unconditionally swallows failures (`.catch(() => "")`) and falls back to
    // the local ref, so it can never surface a credential-bearing message on
    // its own either. This proves the credentialed HTTPS path stays safe
    // end-to-end against a real rejection (401), not just the dropped
    // connection the existing ECONNREFUSED coverage exercises.
    await git(repo, ["update-server-info"]);
    const server = await startDumbHttpsServer(repo, { unauthorized: true });
    try {
      await withGitSslNoVerify(async () => {
        const credentialedUrl = server.url.replace(
          "https://",
          "https://x-access-token:sekrit-token-401@",
        );
        const provider = createGitRefsProviderFromContent({ repo: credentialedUrl, cacheDir });

        await assert.rejects(
          () => provider.listVersions(),
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.ok(
              !error.message.includes("sekrit-token-401"),
              `credential leaked into the message:\n${error.message}`,
            );
            const basic = `Basic ${Buffer.from("x-access-token:sekrit-token-401").toString("base64")}`;
            assert.ok(
              !error.message.includes(basic),
              `Authorization header leaked into the message:\n${error.message}`,
            );
            return true;
          },
        );
        assert.ok(
          server.authorizations.length > 0,
          "expected the server to have received at least one request",
        );
      });
    } finally {
      await server.close();
    }
  },
);

test("runGitRedactingRepo replaces a leaked header value with [redacted], not just a no-op split", async () => {
  const binDir = await mkdtemp(path.join(os.tmpdir(), "docs-sources-fakegit-"));
  const fakeGit = path.join(binDir, "git");
  // A "git" that misbehaves and echoes the extraHeaderEnv value into stderr
  // — simulating a verbose/traced failure mode — so the test proves the
  // header-value branch of the redaction actually replaces matching text.
  // The existing connection-refused coverage never puts the header value
  // into git's error text in the first place, so it cannot tell a working
  // substitution apart from a no-op one.
  await writeFile(
    fakeGit,
    '#!/bin/sh\necho "fake git failure, saw header: $GIT_CONFIG_VALUE_0" 1>&2\nexit 1\n',
  );
  await chmod(fakeGit, 0o755);

  const originalPath = process.env.PATH;
  process.env.PATH = `${binDir}${path.delimiter}${originalPath ?? ""}`;
  try {
    const credentialedUrl = "https://testuser:sekrit-token-minor2@example.invalid/repo.git";
    const provider = createGitRefsProvider({ repo: credentialedUrl, versions, cacheDir });
    await assert.rejects(
      () => provider.loadVersion(versions[0] as DocVersion),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(
          error.message.includes("[redacted]"),
          `expected [redacted] in:\n${error.message}`,
        );
        assert.ok(
          !error.message.includes("sekrit-token-minor2"),
          `credential leaked into the message:\n${error.message}`,
        );
        const basic = Buffer.from("testuser:sekrit-token-minor2", "utf8").toString("base64");
        assert.ok(
          !error.message.includes(basic),
          `base64 header value leaked into the message:\n${error.message}`,
        );
        return true;
      },
    );
  } finally {
    if (originalPath === undefined) {
      // Unlike a plain object, assigning `undefined` to process.env stores
      // the literal string "undefined" rather than unsetting the var, so
      // `delete` is required here for correctness, not just style.
      delete process.env.PATH;
    } else {
      process.env.PATH = originalPath;
    }
    await rm(binDir, { recursive: true, force: true });
  }
});

test("splitRepoCredentials normalizes the URL the same way whether or not it carries credentials", () => {
  const plain = splitRepoCredentials("HTTPS://Example.COM/repo.git");
  const credentialed = splitRepoCredentials("https://user:pw@Example.COM/repo.git");
  assert.equal(plain.url, "https://example.com/repo.git");
  assert.equal(plain.url, credentialed.url);
  assert.equal(plain.extraHeaderEnv, undefined);
  assert.ok(
    credentialed.extraHeaderEnv,
    "expected the credentialed form to still produce a header",
  );

  // ssh/scp-like addresses (and local paths, exercised elsewhere) are
  // untouched by this normalization: it applies only to http(s) URLs.
  assert.deepEqual(splitRepoCredentials("git@Example.COM:coder/coder.git"), {
    url: "git@Example.COM:coder/coder.git",
  });
  assert.deepEqual(splitRepoCredentials("ssh://git@Example.COM/repo.git"), {
    url: "ssh://git@Example.COM/repo.git",
  });
});
