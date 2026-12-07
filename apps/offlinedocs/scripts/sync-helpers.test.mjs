import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  SVG_PATH_SPELLINGS,
  compileVercelHeaders,
  headersForPath,
} from "../../docs/scripts/vercel-headers.mjs";
import { syncDocSource, withOpenApiReference } from "@coder/docs-build";
import { openApiDataFile } from "@coder/docs-config";
import { createLocalTreeProvider } from "@coder/docs-sources";
import { buildOutputConfig } from "./build-output-helpers.mjs";
import {
  OPENAPI_DATA_ID,
  assertDeployHasCorpus,
  corpusSourceLink,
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

// Git deployments compile vercel.json with Vercel's compiler and PR previews with
// buildOutputConfig, so every expectation must hold under both.
const compilers = {
  vercel: (headers) => compileVercelHeaders(headers),
  "build output": (headers) => buildOutputConfig({ headers, staticFiles: [] }).routes,
};

const forEachCompiler = async (check) => {
  const config = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
  for (const [name, compile] of Object.entries(compilers)) {
    const routes = compile(config.headers);
    check((urlPath) => headersForPath(routes, urlPath), name);
  }
};

test("vercel.json sets the global security headers on every path", async () => {
  await forEachCompiler((headersFor, compiler) => {
    for (const urlPath of ["/", "/install/", "/a.png"]) {
      const headers = headersFor(urlPath);
      const label = `${compiler} ${urlPath}`;
      assert.equal(headers["x-content-type-options"], "nosniff", label);
      assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin", label);
      assert.match(headers["content-security-policy"], /frame-ancestors 'self'/, label);
      assert.doesNotMatch(headers["content-security-policy"], /^sandbox/, label);
    }
  });
});

// Sync keeps the corpus's original file names, so every case of `.svg` must be sandboxed too.
test("vercel.json serves synced SVGs sandboxed however the path is spelled", async () => {
  await forEachCompiler((headersFor, compiler) => {
    for (const urlPath of SVG_PATH_SPELLINGS) {
      const headers = headersFor(urlPath);
      const label = `${compiler} ${urlPath}`;
      assert.equal(headers["content-security-policy"], "sandbox; frame-ancestors 'self'", label);
      assert.equal(headers["x-content-type-options"], "nosniff", label);
    }
  });
});

test("vercel.json types the Markdown twins and llms files", async () => {
  await forEachCompiler((headersFor, compiler) => {
    const expected = [
      ["/install.md", "text/markdown; charset=utf-8"],
      ["/llms.txt", "text/plain; charset=utf-8"],
      ["/v2.38/llms.txt", "text/plain; charset=utf-8"],
      ["/llms-full.txt", "text/plain; charset=utf-8"],
      ["/v2.38/llms-full.txt", "text/plain; charset=utf-8"],
      ["/xllms.txt", undefined],
      ["/v2.38/xllms-full.txt", undefined],
    ];
    for (const [urlPath, contentType] of expected) {
      assert.equal(headersFor(urlPath)["content-type"], contentType, `${compiler} ${urlPath}`);
    }
  });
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

const swagger = JSON.parse(
  await readFile(new URL("../../docs/fixtures/openapi/swagger.json", import.meta.url), "utf8"),
);

const source = {
  files: [
    { path: "reference/api/index.md", content: "# REST API\n" },
    { path: "reference/api/users.md", content: "# Users\n" },
    { path: "reference/api/workspaces.md", content: "# Workspaces\n" },
    { path: "reference/api/schemas.md", content: "# Schemas\n" },
  ],
  images: [],
  manifest: {
    versions: ["main"],
    routes: [
      {
        title: "REST API",
        path: "./reference/api/index.md",
        children: [
          { title: "Users", path: "./reference/api/users.md" },
          { title: "Workspaces", path: "./reference/api/workspaces.md" },
          { title: "Schemas", path: "./reference/api/schemas.md" },
        ],
      },
    ],
  },
};

test("the reference data of a release export is where lib/openapi.ts reads it", async () => {
  const exportDir = await mkdtemp(path.join(tmpdir(), "offline-openapi-"));
  const version = exportVersionFromEnv({ DOCS_VERSION: "v2.38.1" });
  assert.equal(version.id, "2.38.1");
  await withOpenApiReference(exportDir, version, source, swagger, {
    logger: { log() {}, warn() {} },
    dataId: OPENAPI_DATA_ID,
  });
  const data = JSON.parse(await readFile(openApiDataFile(exportDir, OPENAPI_DATA_ID), "utf8"));
  assert.ok(data.operations["reference/api/users/create-new-user"]);
});

test("a link out of a DOCS_ROOT corpus points at the repository on GitHub", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "offline-source-link-"));
  const docsRoot = path.join(root, "docs");
  await mkdir(docsRoot);
  await writeFile(
    path.join(docsRoot, "manifest.json"),
    JSON.stringify({ versions: ["main"], routes: [{ title: "Home", path: "./README.md" }] }),
  );
  await writeFile(
    path.join(docsRoot, "README.md"),
    "# Home\n\n[values](../helm/coder/values.yaml)\n",
  );
  const version = exportVersionFromEnv({ DOCS_VERSION: "v2.38.1", DOCS_REF: "v2.38.1" });
  const corpus = await createLocalTreeProvider({ docsRoot, version }).loadVersion(version);
  const contentDir = path.join(root, "content");
  await syncDocSource(corpus, {
    contentDir,
    publicDir: path.join(root, "public"),
    sourceLink: corpusSourceLink(
      { DOCS_SOURCE_REPO: "https://github.com/coder/coder" },
      version.ref,
    ),
  });
  const page = await readFile(path.join(contentDir, "index.md"), "utf8");
  assert.ok(
    page.includes("[values](https://github.com/coder/coder/blob/v2.38.1/helm/coder/values.yaml)"),
  );
});

test("corpusSourceLink prefers DOCS_REPO and has no link without a GitHub repository", () => {
  const both = corpusSourceLink(
    { DOCS_REPO: "https://github.com/a/b", DOCS_SOURCE_REPO: "https://github.com/c/d" },
    "main",
  );
  assert.equal(both("x.go"), "https://github.com/a/b/blob/main/x.go");
  assert.equal(corpusSourceLink({}, "main"), undefined);
});

test("corpusSourceLink treats an empty DOCS_REPO as unset", () => {
  const link = corpusSourceLink(
    { DOCS_REPO: "", DOCS_SOURCE_REPO: "https://github.com/coder/coder" },
    "v2.38.1",
  );
  assert.equal(link("x.go"), "https://github.com/coder/coder/blob/v2.38.1/x.go");
});
