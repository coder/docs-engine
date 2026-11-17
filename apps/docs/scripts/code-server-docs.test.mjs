import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { versionBaseUrl } from "@coder/docs-next/version-routing";
import {
  CODE_SERVER_ROUTE,
  addCodeServerToRootMeta,
  codeServerDocsRoot,
  codeServerRoutes,
  codeServerSyncOptions,
  codeServerVersion,
  parseCodeServerPin,
  readCodeServerPin,
} from "./code-server-docs.mjs";
import { singleVersionFromEnv } from "./single-version.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sha = "910dcd28ab29fdadad54d55543b632c680e85d9f";

test("the committed pin parses", async () => {
  const pin = await readCodeServerPin(appDir);
  assert.equal(pin.repo, "coder/code-server");
  assert.match(pin.ref, /^[0-9a-f]{40}$/);
});

test("a pin names coder/code-server at a full commit sha", () => {
  assert.deepEqual(parseCodeServerPin({ repo: "coder/code-server", ref: sha }), {
    repo: "coder/code-server",
    ref: sha,
  });
});

test("a pin refuses a branch, a short or uppercase sha, another repo, or extra keys", () => {
  for (const bad of [
    { repo: "coder/code-server", ref: "main" },
    { repo: "coder/code-server", ref: sha.slice(0, 12) },
    { repo: "coder/code-server", ref: sha.toUpperCase() },
    { repo: "coder/code-server", ref: `${sha}\n` },
    { repo: "attacker/code-server", ref: sha },
    { repo: "https://github.com/coder/code-server", ref: sha },
    { repo: "coder/code-server", ref: sha, path: "../.." },
    { repo: "coder/code-server" },
    [sha],
    null,
    sha,
  ]) {
    assert.throws(() => parseCodeServerPin(bad), /code-server-docs\.json/, JSON.stringify(bad));
  }
});

test("a pin file that is not JSON fails with its path", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "code-server-pin-"));
  try {
    await writeFile(path.join(dir, "code-server-docs.json"), "{ref: main}");
    await assert.rejects(readCodeServerPin(dir), /code-server-docs\.json/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a single-version build carries code-server only as the root-served mainline", () => {
  const base = { DOCS_VERSION_ID: "2.39", DOCS_VERSION_REF: "v2.39.0" };
  const mainline = singleVersionFromEnv({ ...base, DOCS_VERSION_ROOT: "1" });
  assert.equal(codeServerVersion([mainline]), mainline);
  assert.equal(codeServerVersion([singleVersionFromEnv(base)]), undefined);
  assert.equal(
    codeServerVersion([
      singleVersionFromEnv({ ...base, DOCS_VERSION_ID: "2.38", DOCS_VERSION_REF: "v2.38.6" }),
    ]),
    undefined,
  );
  assert.equal(
    codeServerVersion([
      singleVersionFromEnv({ DOCS_VERSION_ID: "main", DOCS_VERSION_REF: "main" }),
    ]),
    undefined,
  );
});

test("a multi-version build carries code-server in the latest entry only", () => {
  const list = [
    { id: "0.2", label: "v0.2", ref: "release/0.2", latest: true },
    { id: "0.1", label: "v0.1", ref: "release/0.1" },
    { id: "main", label: "main", ref: "main" },
  ];
  assert.equal(codeServerVersion(list), list[0]);
  assert.equal(codeServerVersion(list.slice(1)), undefined);
});

test("a self URL pinned to a code-server release stays absolute", () => {
  const { keepSelfUrl } = codeServerSyncOptions({
    contentRoot: "/app/content",
    publicDir: "/app/public",
    versionBase: "/",
    ref: sha,
  });
  assert.equal(keepSelfUrl("v4.8.0/FAQ"), true);
  assert.equal(keepSelfUrl("v4.8.0"), true);
  assert.equal(keepSelfUrl("v4.103.2/install"), true);
  assert.equal(keepSelfUrl("FAQ"), false);
  assert.equal(keepSelfUrl("v4/FAQ"), false);
  assert.equal(keepSelfUrl("v4.8.0-notes"), false);
  assert.equal(keepSelfUrl("install/v4.8.0"), false);
});

test("the sync options nest from the manifest and keep coder.com's links in the build", () => {
  const version = { id: "2.39", label: "v2.39", ref: "v2.39.0", latest: true };
  const options = codeServerSyncOptions({
    contentRoot: "/app/content/2.39",
    publicDir: "/app/public",
    versionBase: versionBaseUrl(version),
    ref: sha,
  });
  assert.equal(options.contentDir, path.join("/app/content/2.39", CODE_SERVER_ROUTE));
  assert.equal(options.baseUrl, "/code-server");
  assert.equal(options.nestFromManifest, true);
  assert.equal(options.strict, true);
  assert.deepEqual(options.selfUrlPrefixes, [
    "https://coder.com/docs/code-server/latest",
    "https://coder.com/docs/code-server/main",
    "https://coder.com/docs/code-server",
  ]);
  assert.equal(
    options.sourceLink("ci/helm-chart/values.yaml"),
    `https://github.com/coder/code-server/blob/${sha}/ci/helm-chart/values.yaml`,
  );
});

test("the sync options sit under a prefixed version's base", () => {
  const options = codeServerSyncOptions({
    contentRoot: "/c",
    publicDir: "/p",
    versionBase: "/v0.2",
    ref: sha,
  });
  assert.equal(options.baseUrl, "/v0.2/code-server");
});

test("the docs come from CODE_SERVER_DOCS_ROOT, else the fixture, never the fixture on a publish", () => {
  assert.deepEqual(codeServerDocsRoot({ CODE_SERVER_DOCS_ROOT: "/cs/docs" }, appDir), {
    docsRoot: "/cs/docs",
    fixture: false,
  });
  assert.deepEqual(codeServerDocsRoot({}, appDir), {
    docsRoot: path.join(appDir, "fixtures", "code-server-docs"),
    fixture: true,
  });
  assert.deepEqual(codeServerDocsRoot({ CODE_SERVER_DOCS_ROOT: "" }, appDir).fixture, true);
  assert.throws(
    () => codeServerDocsRoot({ DOCS_PUBLISH: "1", CODE_SERVER_DOCS_ROOT: "" }, appDir),
    /CODE_SERVER_DOCS_ROOT/,
  );
});

test("the committed fixture has a manifest", async () => {
  const { docsRoot } = codeServerDocsRoot({}, appDir);
  const manifest = JSON.parse(await readFile(path.join(docsRoot, "manifest.json"), "utf8"));
  assert.ok(manifest.routes.length > 0);
});

test("the root meta lists code-server after the coder pages", () => {
  assert.deepEqual(addCodeServerToRootMeta({ pages: ["index", "admin"] }), {
    pages: ["index", "admin", "code-server"],
  });
  assert.deepEqual(addCodeServerToRootMeta({ pages: ["index", "code-server"] }), {
    pages: ["index", "code-server"],
  });
  // With no pages list Fumadocs already shows every folder; adding one would hide the rest.
  assert.deepEqual(addCodeServerToRootMeta({ title: "Home" }), { title: "Home" });
});

test("code-server routes are listed under its folder in the slug manifest", () => {
  assert.deepEqual(codeServerRoutes(["", "install", "FAQ"]), [
    "code-server",
    "code-server/install",
    "code-server/FAQ",
  ]);
});
