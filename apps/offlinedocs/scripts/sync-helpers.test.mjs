import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertDeployHasCorpus,
  exportVersionFromEnv,
  githubBlobSourceLink,
  redactRepoUrl,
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

const headersByKey = (rule) => Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));

// The deploy config must keep the security headers —
// sandboxed SVG serving and the global nosniff/referrer/frame-ancestors set.
test("vercel.json serves synced SVGs sandboxed and sets global security headers", async () => {
  const config = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));

  const globalRule = config.headers.find((rule) => rule.source === "/(.*)");
  const globalHeaders = headersByKey(globalRule);
  assert.equal(globalHeaders["X-Content-Type-Options"], "nosniff");
  assert.equal(globalHeaders["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(globalHeaders["Content-Security-Policy"], /frame-ancestors 'self'/);

  // Match by what each source actually matches, not how it's spelled, so an
  // upper-case extension such as the corpus's own `.SVG` files is covered.
  // Exclude the catch-all rule, which also matches every sample.
  const matchesEveryCase = (rule) =>
    rule.source !== "/(.*)" &&
    ["/foo.svg", "/foo.SVG", "/foo.Svg"].every((sample) =>
      new RegExp(`^${rule.source}$`).test(sample),
    );
  const svgRule = config.headers.find(matchesEveryCase);
  assert.ok(svgRule, "no header rule sandboxes every case of the .svg extension");
  const svgHeaders = headersByKey(svgRule);
  assert.match(svgHeaders["Content-Security-Policy"], /^sandbox/);
  assert.equal(svgHeaders["X-Content-Type-Options"], "nosniff");
  // Later rules win on same-key overlap, so the SVG sandbox must come after
  // the global CSP rule.
  assert.ok(config.headers.indexOf(svgRule) > config.headers.indexOf(globalRule));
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
  assert.ok(names.includes("@coder/offlinedocs#build"));
  assert.ok(names.includes("@coder/offlinedocs#typecheck"));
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

test("DOCS_VERSION names the export's version", () => {
  assert.deepEqual(exportVersionFromEnv({}), {
    id: "main",
    label: "main",
    ref: "main",
    latest: true,
  });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "main" }), {
    id: "main",
    label: "main",
    ref: "main",
    latest: true,
  });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "v2.38.1" }), {
    id: "2.38.1",
    label: "v2.38.1",
    ref: "main",
    latest: true,
  });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "2.38.1", DOCS_REF: "v2.38.1" }), {
    id: "2.38.1",
    label: "v2.38.1",
    ref: "v2.38.1",
    latest: true,
  });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "v2.38" }), {
    id: "2.38",
    label: "v2.38",
    ref: "main",
    latest: true,
  });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "" }), exportVersionFromEnv({}));
});

test("a DOCS_VERSION that isn't a version or main fails the sync", () => {
  for (const value of ["latest", "v2", "2.38.1-rc.1", "release/2.38", " v2.38.1"]) {
    assert.throws(() => exportVersionFromEnv({ DOCS_VERSION: value }), /DOCS_VERSION/, value);
  }
});
