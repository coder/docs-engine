import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { DocSource } from "@coder/docs-config";
import {
  clearOpenApi,
  openApiDataDir,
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

test("only the mainline renders the reference, unless every version is asked for or it is off", () => {
  assert.equal(rendersOpenApi({ id: "2.38", latest: true }, {}), true);
  assert.equal(rendersOpenApi({ id: "2.37" }, {}), false);
  assert.equal(rendersOpenApi({ id: "2.37" }, { DOCS_OPENAPI_VERSIONS: "all" }), true);
  assert.equal(rendersOpenApi({ id: "2.38", latest: true }, { DOCS_OPENAPI: "0" }), false);
});

test("the version's reference data is written where the page renderer reads it", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  const next = await withOpenApiReference(appDir, { id: "2.38" }, source, swagger, quiet);
  assert.ok(next.files.some((file) => file.path === "reference/api/users/create-new-user.md"));
  const data = JSON.parse(await readFile(path.join(openApiDataDir(appDir), "2.38.json"), "utf8"));
  assert.deepEqual(Object.keys(data).sort(), ["anchors", "document", "landing", "operations"]);
  assert.equal(data.landing.route, "reference/api");
  await clearOpenApi(appDir);
  await assert.rejects(stat(openApiDataDir(appDir)), { code: "ENOENT" });
});

test("a version without a Swagger document keeps its Markdown reference and writes nothing", async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "openapi-output-"));
  const next = await withOpenApiReference(appDir, { id: "2.10" }, source, undefined, quiet);
  assert.equal(next, source);
  await assert.rejects(stat(openApiDataDir(appDir)), { code: "ENOENT" });
});
