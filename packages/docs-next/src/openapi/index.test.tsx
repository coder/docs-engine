import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { OpenApiPagesData } from "@coder/docs-config";
import { createOpenApiRenderBody, pruneDocument } from "./index.js";

const ROUTE = "reference/api/secrets/get-secret";

function pagesData(spec: Record<string, unknown>): OpenApiPagesData {
  return {
    document: spec,
    operations: { [ROUTE]: { method: "get", path: "/api/v2/secret" } },
    anchors: {},
    landing: { route: "reference/api", setupId: "set-up-your-environment", sections: [] },
    schemas: { route: "reference/api/schemas", rows: [] },
  };
}

const withSchema = (schema: Record<string, unknown>) => ({
  openapi: "3.0.3",
  info: { title: "Coder API", version: "2.0" },
  paths: {
    "/api/v2/secret": {
      get: {
        summary: "Get secret",
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Secret" } } },
          },
        },
      },
    },
  },
  components: { schemas: { Secret: schema } },
});

test("an API document with an external $ref is rejected before the bundler can read it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "openapi-ref-"));
  const secret = path.join(dir, "secret.json");
  await writeFile(secret, JSON.stringify({ type: "string", description: "do-not-leak" }));
  for (const target of [secret, `file://${secret}`, "https://example.com/schema.json"]) {
    const renderBody = createOpenApiRenderBody(async () => pagesData(withSchema({ $ref: target })));
    await assert.rejects(
      renderBody({ versionId: undefined, slugs: ROUTE.split("/"), hrefFor: (r) => `/${r}/` }),
      (error: Error) => {
        assert.match(
          error.message,
          /\$ref at \/components\/schemas\/Secret\/\$ref is not an in-document reference/,
        );
        assert.doesNotMatch(error.message, /do-not-leak/);
        return true;
      },
      target,
    );
  }
});

const ref = (kind: string, name: string) => ({ $ref: `#/components/${kind}/${name}` });

const api = {
  openapi: "3.0.3",
  info: { title: "Coder API", version: "2.0", description: "Not carried." },
  servers: [{ url: "{deployment}" }],
  paths: {
    "/api/v2/a/{id}": {
      parameters: [ref("parameters", "Id")],
      get: {
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: ref("schemas", "A") } },
          },
        },
      },
    },
    "/api/v2/d": {
      get: {
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: ref("schemas", "D") } },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      CoderSessionToken: { type: "apiKey", in: "header", name: "Coder-Session-Token" },
    },
    parameters: { Id: { name: "id", in: "path", required: true, schema: ref("schemas", "Id") } },
    schemas: {
      A: { type: "object", properties: { b: ref("schemas", "B") } },
      B: { type: "array", items: ref("schemas", "C") },
      C: { type: "object", properties: { back: ref("schemas", "A"), self: ref("schemas", "C") } },
      D: { type: "string" },
      Id: { type: "string", format: "uuid" },
    },
  },
};

test("a pruned page keeps its operation, its path's parameters and every schema they reach, and nothing else", () => {
  const pruned = pruneDocument(api, "/api/v2/a/{id}", "get");
  assert.deepEqual(Object.keys(pruned.paths as object), ["/api/v2/a/{id}"]);
  const item = (pruned.paths as Record<string, Record<string, unknown>>)["/api/v2/a/{id}"];
  assert.deepEqual(item?.parameters, [ref("parameters", "Id")]);
  assert.deepEqual(Object.keys(item ?? {}).sort(), ["get", "parameters"]);
  const components = pruned.components as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(components.schemas ?? {}).sort(), ["A", "B", "C", "Id"]);
  assert.deepEqual(components.parameters, api.components.parameters);
  assert.deepEqual(components.securitySchemes, api.components.securitySchemes);
  assert.deepEqual(pruned.info, { title: "Coder API", version: "2.0" });
  assert.deepEqual(pruned.servers, api.servers);
});

test("a component whose name holds / or ~ is kept when its reference escapes them", () => {
  const document = {
    openapi: "3.0.3",
    info: { title: "T", version: "1" },
    paths: {
      "/x": {
        get: {
          responses: {
            "200": {
              description: "OK",
              content: { "application/json": { schema: { $ref: "#/components/schemas/a~1b~0c" } } },
            },
          },
        },
      },
    },
    components: { schemas: { "a/b~c": { type: "string" } } },
  };
  const pruned = pruneDocument(document, "/x", "get");
  const components = pruned.components as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(components.schemas ?? {}), ["a/b~c"]);
});

test("pruning a page whose operation isn't in the document fails", () => {
  assert.throws(() => pruneDocument(api, "/api/v2/a/{id}", "post"), /no post \/api\/v2\/a\/\{id\}/);
});
