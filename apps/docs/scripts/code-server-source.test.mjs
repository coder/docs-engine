import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { syncDocSource } from "@coder/docs-build";
import { createLocalTreeProvider } from "@coder/docs-sources";
import {
  CODER_EXTRA_RESERVED_ROUTES,
  codeServerFromEnv,
  codeServerRouteMap,
  codeServerRoutes,
  codeServerSyncOptions,
} from "./code-server-source.mjs";

const fixture = path.join(
  path.dirname(path.dirname(fileURLToPath(import.meta.url))),
  "fixtures",
  "code-server",
);

test("the code-server source comes from DOCS_CODE_SERVER_ROOT and is off without it", () => {
  assert.equal(codeServerFromEnv({}), undefined);
  assert.deepEqual(codeServerFromEnv({ DOCS_CODE_SERVER_ROOT: "/cs/docs" }), {
    docsRoot: "/cs/docs",
    ref: "main",
    repo: "https://github.com/coder/code-server",
  });
  assert.equal(
    codeServerFromEnv({ DOCS_CODE_SERVER_ROOT: "/cs/docs", DOCS_CODE_SERVER_REF: "v4.8.0" }).ref,
    "v4.8.0",
  );
  assert.throws(
    () => codeServerFromEnv({ DOCS_CODE_SERVER_ROOT: "/cs/docs", DOCS_CODE_SERVER_REF: "a b" }),
    /not a plain ref name/,
  );
});

test("a code-server repo that is not a GitHub repository is refused instead of dropping the source links", () => {
  const env = { DOCS_CODE_SERVER_ROOT: "/cs/docs" };
  assert.throws(
    () =>
      codeServerFromEnv({ ...env, DOCS_CODE_SERVER_REPO: "https://example.com/coder/code-server" }),
    /not a GitHub repository/,
  );
  assert.equal(
    codeServerFromEnv({ ...env, DOCS_CODE_SERVER_REPO: "git@github.com:coder/code-server.git" })
      .repo,
    "git@github.com:coder/code-server.git",
  );
});

test("the sync options put code-server under the version's own base URL", () => {
  assert.equal(codeServerSyncOptions({ id: "0.2", latest: true }).baseUrl, "/code-server");
  assert.equal(
    codeServerSyncOptions({ id: "v2.30", latest: false }).baseUrl,
    "/@v2.30/code-server",
  );
});

test("the Coder corpus reserves the code-server route", () => {
  assert.deepEqual(CODER_EXTRA_RESERVED_ROUTES, ["code-server"]);
});

test("routes and per-route maps move under code-server, with the root at code-server itself", () => {
  assert.deepEqual(codeServerRoutes(["", "install", "install/npm"]), [
    "code-server",
    "code-server/install",
    "code-server/install/npm",
  ]);
  assert.deepEqual(codeServerRouteMap({ "": 1, FAQ: 2 }), {
    "code-server": 1,
    "code-server/FAQ": 2,
  });
});

test("the real code-server markup syncs into a nested code-server tree with its own links mapped", async (t) => {
  const out = await mkdtemp(path.join(tmpdir(), "code-server-source-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const version = { id: "code-server", label: "code-server", ref: "main", latest: true };
  const source = await createLocalTreeProvider({ docsRoot: fixture, version }).loadVersion(version);
  const result = await syncDocSource(source, {
    contentDir: path.join(out, "content"),
    publicDir: path.join(out, "public"),
    strict: true,
    ...codeServerSyncOptions({ id: "0.2", latest: true }),
  });
  assert.deepEqual(result.pages.toSorted(), ["", "FAQ", "guide", "install", "npm"]);

  const page = (name) => readFile(path.join(out, "content", name), "utf8");
  // The old coder.com <title>s ride along as seo_title; the page title stays the H1.
  assert.ok(
    (await page("guide.md")).startsWith(
      '---\ntitle: "Setup Guide"\nseo_title: "Securely Access & Expose code-server | code-server Docs"\n',
    ),
  );
  assert.doesNotMatch(await page("npm.md"), /seo_title/);
  const install = await page("install.md");
  // Self URLs, including the /latest/ form and an anchor, become routes under /code-server.
  assert.match(install, /\]\(\/code-server\/npm\)/);
  assert.match(install, /\]\(\/code-server\/FAQ#how-does-the-config-file-work\)/);
  assert.doesNotMatch(install, /coder\.com\/docs\/code-server/);
  assert.match(await page("index.md"), /\]\(\/code-server\/install\)/);
  // The doctoc block is gone, so the page's own "On this page" list is the only one.
  assert.doesNotMatch(install, /\(#installsh\)/);
  // The sidebar nests npm under Install while its URL stays flat.
  const nested = JSON.parse(await page(path.join("install", "meta.json")));
  assert.ok(JSON.stringify(nested).includes("../npm"));
});
