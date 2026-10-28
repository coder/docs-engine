import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createOpenApiRenderBody, type OpenApiPagesData } from "./index.js";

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
  for (const ref of [secret, `file://${secret}`, "https://example.com/schema.json"]) {
    const renderBody = createOpenApiRenderBody(async () => pagesData(withSchema({ $ref: ref })));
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
      ref,
    );
  }
});
