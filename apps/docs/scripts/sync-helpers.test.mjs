import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DOCS_CONTENT_SECURITY_POLICY } from "@coder/docs-config";
import { SVG_PATH_SPELLINGS, compileVercelHeaders, headersForPath } from "./vercel-headers.mjs";
import {
  assertDeployHasCorpus,
  buildSlugManifest,
  formatSyncIssue,
  githubBlobSourceLink,
  latestLastSyncOrder,
  redactRepoUrl,
  lastModifiedPath,
  slugManifestPath,
} from "./sync-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// A token-in-URL DOCS_REPO must never reach build logs verbatim.
test("redactRepoUrl strips URL userinfo but keeps host and path", () => {
  assert.equal(
    redactRepoUrl("https://x-access-token:ghp_secret123@github.com/coder/coder"),
    "https://github.com/coder/coder",
  );
  assert.ok(!redactRepoUrl("https://oauth2:glpat-abc@example.com/x/y.git").includes("glpat-abc"));
});

test("redactRepoUrl leaves credential-free values usable", () => {
  assert.equal(redactRepoUrl("https://github.com/coder/coder"), "https://github.com/coder/coder");
  assert.equal(redactRepoUrl("/tmp/checkouts/coder"), "/tmp/checkouts/coder");
});

test("redactRepoUrl drops the userinfo of scp-like addresses", () => {
  assert.equal(redactRepoUrl("git@github.com:coder/coder.git"), "github.com:coder/coder.git");
});

// sourceLink must derive from the actual DOCS_REPO, not a
// hardcoded github.com/coder/coder.
test("githubBlobSourceLink builds blob URLs from the parsed owner/name", () => {
  const link = githubBlobSourceLink("https://github.com/coder/coder", "v2.37.0");
  assert.equal(
    link("docs/README.md"),
    "https://github.com/coder/coder/blob/v2.37.0/docs/README.md",
  );

  const fork = githubBlobSourceLink("https://github.com/nickv/coder-fork.git", "main");
  assert.equal(fork("docs/a.md"), "https://github.com/nickv/coder-fork/blob/main/docs/a.md");

  const ssh = githubBlobSourceLink("git@github.com:coder/coder.git", "main");
  assert.equal(ssh("docs/a.md"), "https://github.com/coder/coder/blob/main/docs/a.md");
});

// Single-version mode (DOCS_ROOT) has no DOCS_REPO to derive a source link
// from, so sync-docs.mjs falls back to DOCS_SOURCE_REPO; this is the shape
// that fallback call takes, with a branch-style ref rather than a tag.
test("githubBlobSourceLink covers the DOCS_ROOT source-repo fallback", () => {
  const link = githubBlobSourceLink("https://github.com/coder/coder", "release/2.36");
  const url = link("docs/README.md");
  assert.match(url, /coder\/coder/);
  assert.match(url, /release\/2\.36/);

  assert.equal(githubBlobSourceLink(undefined, "release/2.36"), undefined);
});

test("githubBlobSourceLink omits the link for non-github.com corpora", () => {
  assert.equal(githubBlobSourceLink(undefined, "main"), undefined);
  assert.equal(githubBlobSourceLink("/tmp/checkouts/coder", "main"), undefined);
  assert.equal(githubBlobSourceLink("https://gitlab.example.com/coder/coder", "main"), undefined);
  assert.equal(
    githubBlobSourceLink("https://github.com.evil.example/coder/coder", "main"),
    undefined,
  );
});

// A Vercel deploy without a corpus env must fail, never publish
// the fixture site.
test("assertDeployHasCorpus throws on VERCEL without DOCS_REPO/DOCS_ROOT", () => {
  assert.throws(() => assertDeployHasCorpus({ VERCEL: "1" }), /DOCS_REPO/);
});

test("assertDeployHasCorpus allows deploys with a corpus and all local builds", () => {
  assertDeployHasCorpus({ VERCEL: "1", DOCS_REPO: "https://github.com/coder/coder" });
  assertDeployHasCorpus({ VERCEL: "1", DOCS_ROOT: "/tmp/coder/docs" });
  assertDeployHasCorpus({});
});

// The latest (root-served) version must sync last so its images
// win path collisions in the shared public/; other versions keep their order.
test("latestLastSyncOrder moves the latest version to the end, stably", () => {
  const versions = [{ id: "2.37", latest: true }, { id: "2.36" }, { id: "2.35" }, { id: "main" }];
  assert.deepEqual(
    latestLastSyncOrder(versions).map((v) => v.id),
    ["2.36", "2.35", "main", "2.37"],
  );
  // The display list is untouched.
  assert.equal(versions[0].id, "2.37");
});

const vercelHeadersFor = async (urlPath) => {
  const config = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
  return headersForPath(compileVercelHeaders(config.headers), urlPath);
};

test("vercel.json sets the global security headers on every path", async () => {
  for (const urlPath of ["/", "/docs/install", "/a.png"]) {
    const headers = await vercelHeadersFor(urlPath);
    assert.equal(headers["x-content-type-options"], "nosniff", urlPath);
    assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin", urlPath);
    assert.match(headers["content-security-policy"], /frame-ancestors 'self'/, urlPath);
    assert.doesNotMatch(headers["content-security-policy"], /^sandbox/, urlPath);
  }
});

// Sync keeps the corpus's original file names, so every case of `.svg` must be sandboxed too.
test("vercel.json serves synced SVGs sandboxed however the path is spelled", async () => {
  for (const urlPath of SVG_PATH_SPELLINGS) {
    const headers = await vercelHeadersFor(urlPath);
    assert.equal(headers["content-security-policy"], "sandbox; frame-ancestors 'self'", urlPath);
    assert.equal(headers["x-content-type-options"], "nosniff", urlPath);
  }
});

test("vercel.json types the Markdown twins and llms files and caches hashed assets", async () => {
  const markdown = "text/markdown; charset=utf-8";
  const text = "text/plain; charset=utf-8";
  const immutable = "public, max-age=31536000, immutable";
  const expected = [
    ["/docs/install.md", "content-type", markdown],
    ["/llms.txt", "content-type", text],
    ["/v2.38/llms.txt", "content-type", text],
    ["/llms-full.txt", "content-type", text],
    ["/v2.38/llms-full.txt", "content-type", text],
    ["/_next/static/chunks/a.js", "cache-control", immutable],
    ["/v2.38/_next/static/chunks/a.js", "cache-control", immutable],
  ];
  for (const [urlPath, key, value] of expected) {
    assert.equal((await vercelHeadersFor(urlPath))[key], value, urlPath);
  }
  for (const urlPath of ["/xllms.txt", "/v2.38/xllms-full.txt"]) {
    assert.equal((await vercelHeadersFor(urlPath))["content-type"], undefined, urlPath);
  }
  for (const urlPath of ["/docs/install", "/foo_next/static/a.js"]) {
    assert.doesNotMatch((await vercelHeadersFor(urlPath))["cache-control"], /immutable/, urlPath);
  }
});

// A static vercel.json cannot vary by environment, so the stitched deployment
// ships the policy for DOCS_ANALYTICS off; the router's archive headers and
// this file must agree on it.
test("vercel.json ships the shared policy for a deployment with analytics off", async () => {
  const config = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
  const globalRule = config.headers.find((rule) => rule.source === "/(.*)");
  const csp = globalRule.headers.find((h) => h.key === "Content-Security-Policy");
  assert.equal(csp.value, DOCS_CONTENT_SECURITY_POLICY);
});

test("turbo.json passes DOCS_ANALYTICS to the docs build", async () => {
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  assert.ok(config.tasks["@coder/docs-site#build"].env.includes("DOCS_ANALYTICS"));
});

// Turbo hashes a task's inputs before its
// dependencies run, and the synced corpus is gitignored, so any cacheable
// task that depends on the uncacheable `sync` has a constant hash per commit
// and would silently cache-hit past a corpus change. Pin that every
// sync-dependent task — typecheck included — is itself uncacheable.
test("turbo.json marks every sync-dependent task uncacheable", async () => {
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  const syncDependents = Object.entries(config.tasks).filter(([, task]) =>
    (task.dependsOn ?? []).includes("sync"),
  );
  const names = syncDependents.map(([name]) => name);
  assert.ok(names.includes("@coder/docs-site#build"));
  assert.ok(names.includes("@coder/docs-site#typecheck"));
  for (const [name, task] of syncDependents) {
    assert.equal(task.cache, false, `${name} depends on sync but is cacheable`);
  }
});

// Remote-cache signing was evaluated and
// rejected. The signature key is an HMAC integrity check shared by every
// environment using the cache, so a preview build holding the key can sign
// artifacts production accepts — integrity, not the preview/production
// authorization boundary this needs. And TURBO_REMOTE_CACHE_SIGNATURE_KEY
// is set in no Vercel environment, so enabling it would fail the next deploy.
// Pin that signing stays off until per-environment cache scopes land.
test("turbo.json does not enable remote-cache signing", async () => {
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  assert.notEqual(config.remoteCache?.signature, true);
});

// The per-version build compiles one version per pass, so the switcher's
// same-page targets for every other version come from a manifest the sync
// writes, not from compiled collections.
test("buildSlugManifest keys sorted, deduplicated routes by version id", () => {
  assert.deepEqual(
    buildSlugManifest([
      { id: "2.36", pages: ["admin", "", "admin/users", "admin"] },
      { id: "main", pages: [] },
    ]),
    { 2.36: ["", "admin", "admin/users"], main: [] },
  );
});

test("slugManifestPath lives under the gitignored .generated directory", async () => {
  const manifest = slugManifestPath(appDir);
  assert.equal(path.relative(appDir, manifest), path.join(".generated", "slug-manifest.json"));
  assert.equal(
    path.relative(appDir, lastModifiedPath(appDir)),
    path.join(".generated", "last-modified.json"),
  );
  const ignore = await readFile(path.join(appDir, ".gitignore"), "utf8");
  assert.match(ignore, /^\/\.generated\/$/m);
});

test("formatSyncIssue prints a tab class typo as a sentence with the fix", () => {
  assert.equal(
    formatSyncIssue("latest", "tabClassTypos", { source: "remote-desktops.md", line: 144 }),
    '[sync] latest tabClassTypos: remote-desktops.md:144: <div class="tab"> is not a tab set and renders as plain HTML; did you mean <div class="tabs">?',
  );
  assert.equal(
    formatSyncIssue("latest", "tabClassTypos", {
      source: "snippets/tabs.md",
      line: 3,
      via: "install.md",
    }),
    '[sync] latest tabClassTypos: snippets/tabs.md:3 (included from install.md): <div class="tab"> is not a tab set and renders as plain HTML; did you mean <div class="tabs">?',
  );
});

test("formatSyncIssue prints any other group's entry as JSON", () => {
  assert.equal(
    formatSyncIssue("v2.30", "imageCollisions", { path: "a.png", source: "b.md" }),
    '[sync] v2.30 imageCollisions: {"path":"a.png","source":"b.md"}',
  );
});
