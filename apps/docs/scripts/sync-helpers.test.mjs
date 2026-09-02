import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertDeployHasCorpus,
  githubBlobSourceLink,
  latestLastSyncOrder,
  redactRepoUrl,
} from "./sync-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// DOCS-832: a token-in-URL DOCS_REPO must never reach build logs verbatim.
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

// DOCS-841: sourceLink must derive from the actual DOCS_REPO, not a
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

// DOCS-842: a Vercel deploy without a corpus env must fail, never publish
// the fixture site.
test("assertDeployHasCorpus throws on VERCEL without DOCS_REPO/DOCS_ROOT", () => {
  assert.throws(() => assertDeployHasCorpus({ VERCEL: "1" }), /DOCS_REPO/);
});

test("assertDeployHasCorpus allows deploys with a corpus and all local builds", () => {
  assertDeployHasCorpus({ VERCEL: "1", DOCS_REPO: "https://github.com/coder/coder" });
  assertDeployHasCorpus({ VERCEL: "1", DOCS_ROOT: "/tmp/coder/docs" });
  assertDeployHasCorpus({});
});

// DOCS-804: the latest (root-served) version must sync last so its images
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

// DOCS-806 / DOCS-831: the deploy config must keep the security headers —
// sandboxed SVG serving and the global nosniff/referrer/frame-ancestors set.
test("vercel.json serves synced SVGs sandboxed and sets global security headers", async () => {
  const config = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
  const byKey = (rule) => Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));

  const globalRule = config.headers.find((rule) => rule.source === "/(.*)");
  const globalHeaders = byKey(globalRule);
  assert.equal(globalHeaders["X-Content-Type-Options"], "nosniff");
  assert.equal(globalHeaders["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(globalHeaders["Content-Security-Policy"], /frame-ancestors 'self'/);

  const svgRule = config.headers.find((rule) => rule.source.endsWith(".svg"));
  const svgHeaders = byKey(svgRule);
  assert.match(svgHeaders["Content-Security-Policy"], /^sandbox/);
  assert.equal(svgHeaders["X-Content-Type-Options"], "nosniff");
  // Later rules win on same-key overlap, so the SVG sandbox must come after
  // the global CSP rule.
  assert.ok(config.headers.indexOf(svgRule) > config.headers.indexOf(globalRule));
});
