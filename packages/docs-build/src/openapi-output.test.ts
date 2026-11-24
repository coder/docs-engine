import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type DocSource, openApiDataDir } from "@coder/docs-config";
import {
  OPENAPI_MIN_LINE,
  clearOpenApi,
  rendersOpenApi,
  withOpenApiReference,
} from "./openapi-output.js";

const swagger = JSON.parse(
  await readFile(
    new URL("../../../apps/docs/fixtures/openapi/swagger.json", import.meta.url),
    "utf8",
  ),
);

const source: DocSource = {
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

const quiet = { log() {}, warn() {} };

test(`main and every line or tag from ${OPENAPI_MIN_LINE} render the reference; older ones keep Markdown`, () => {
  assert.equal(OPENAPI_MIN_LINE, "2.24");
  for (const id of ["main", "2.38", "2.24", "2.24.1", "2.39"])
    assert.equal(rendersOpenApi({ id }, {}), true, id);
  for (const id of ["2.23", "2.23.9", "2.9"]) assert.equal(rendersOpenApi({ id }, {}), false, id);
});

test("DOCS_OPENAPI=0, false, off or no, in any case, keeps Markdown for every version", () => {
  for (const value of ["0", "false", "off", "no", "FALSE", "Off", " no "])
    for (const id of ["main", "2.38"])
      assert.equal(rendersOpenApi({ id }, { DOCS_OPENAPI: value }), false, value);
});

test("DOCS_OPENAPI unset, empty, 1, true, on or yes renders the reference", () => {
  assert.equal(rendersOpenApi({ id: "main" }, {}), true);
  for (const value of ["", "1", "true", "on", "yes", "TRUE"])
    assert.equal(rendersOpenApi({ id: "main" }, { DOCS_OPENAPI: value }), true, value);
});

test("an unrecognised DOCS_OPENAPI fails the sync rather than being ignored", () => {
  for (const value of ["disabled", "nope", "2"])
    assert.throws(() => rendersOpenApi({ id: "main" }, { DOCS_OPENAPI: value }), /DOCS_OPENAPI/);
});

test("a corpus with its own versions, such as the fixture, can set its own floor line", () => {
  assert.equal(rendersOpenApi({ id: "0.2" }, {}, "0.2"), true);
  assert.equal(rendersOpenApi({ id: "0.1" }, {}, "0.2"), false);
});

test("the version's reference data is written where the page renderer reads it", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  const next = await withOpenApiReference(appDir, { id: "2.38" }, source, swagger, {
    logger: quiet,
  });
  assert.ok(next.files.some((file) => file.path === "reference/api/users/create-new-user.md"));
  const data = JSON.parse(await readFile(path.join(openApiDataDir(appDir), "2.38.json"), "utf8"));
  assert.deepEqual(Object.keys(data).sort(), [
    "anchors",
    "document",
    "landing",
    "operations",
    "schemas",
  ]);
  assert.equal(data.landing.route, "reference/api");
  await clearOpenApi(appDir);
  await assert.rejects(stat(openApiDataDir(appDir)), { code: "ENOENT" });
});

test("an API landing page nested past the Markdown cap is rejected before it is parsed", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  const deep: DocSource = {
    ...source,
    files: source.files.map((file) =>
      file.path === "reference/api/index.md"
        ? { ...file, content: `# REST API\n\n${">".repeat(101)} deep\n` }
        : file,
    ),
  };
  await assert.rejects(
    withOpenApiReference(appDir, { id: "2.38" }, deep, swagger, { logger: quiet }),
    /nested 101 levels/,
  );
});

test("a version without a Swagger document keeps its Markdown reference and writes nothing", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  const next = await withOpenApiReference(appDir, { id: "2.10" }, source, undefined, {
    logger: quiet,
  });
  assert.equal(next, source);
  await assert.rejects(stat(openApiDataDir(appDir)), { code: "ENOENT" });
});

test("a publish fails rather than ship a selected version without its Swagger document", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  await assert.rejects(
    withOpenApiReference(appDir, { id: "2.38" }, source, undefined, {
      logger: quiet,
      required: true,
    }),
    /2\.38: no Swagger document \(coderd\/apidoc\/swagger\.json\)/,
  );
  await assert.rejects(stat(openApiDataDir(appDir)), { code: "ENOENT" });
});

test("a caller can name the data file, as the single-version offline export does", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  await withOpenApiReference(appDir, { id: "2.38.1" }, source, swagger, {
    logger: quiet,
    dataId: "docs",
  });
  const data = JSON.parse(await readFile(path.join(openApiDataDir(appDir), "docs.json"), "utf8"));
  assert.equal(data.landing.route, "reference/api");
});
