import assert from "node:assert/strict";
import test from "node:test";
import { curlCommand, withCurlSample } from "./curl.js";

const document = {
  openapi: "3.0.3",
  info: { title: "Coder API", version: "2.0" },
  paths: {
    "/api/v2/users/{user}": {
      get: {
        security: [{ CoderSessionToken: [] }],
        parameters: [
          { name: "user", in: "path", required: true, schema: { type: "string" } },
          { name: "q", in: "query", required: false, schema: { type: "string" } },
          { name: "limit", in: "query", required: true, schema: { type: "integer" } },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/v2/users": {
      post: {
        security: [{ CoderSessionToken: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/CreateUser" } },
          },
        },
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/v2/buildinfo": {
      get: { responses: { "200": { description: "OK" } } },
    },
    "/scim/v2/Users": {
      get: { security: [{ Authorization: [] }], responses: { "200": { description: "OK" } } },
    },
  },
  components: {
    securitySchemes: {
      CoderSessionToken: { type: "apiKey", name: "Coder-Session-Token", in: "header" },
      Authorization: { type: "apiKey", name: "Authorization", in: "header" },
    },
    schemas: {
      CreateUser: {
        type: "object",
        required: ["email", "username"],
        properties: {
          email: { type: "string", format: "email" },
          username: { type: "string" },
          name: { type: "string" },
          note: { type: "string", default: "it's" },
        },
      },
    },
  },
};

test("a GET keeps path params as placeholders and adds only required query params", () => {
  assert.equal(
    curlCommand(document, "/api/v2/users/{user}", "get"),
    [
      `curl -X GET "$(coder whoami -o json | jq -r '.[0].url')/api/v2/users/{user}?limit={limit}" \\`,
      `  -H "Coder-Session-Token: $(coder login token)"`,
    ].join("\n"),
  );
});

test("a JSON body is a sample of the schema's required fields", () => {
  assert.equal(
    curlCommand(document, "/api/v2/users", "post"),
    [
      `curl -X POST "$(coder whoami -o json | jq -r '.[0].url')/api/v2/users" \\`,
      `  -H "Coder-Session-Token: $(coder login token)" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{`,
      `  "email": "user@example.com",`,
      `  "username": "string"`,
      `}'`,
    ].join("\n"),
  );
});

test("an operation without security sends no token", () => {
  assert.equal(
    curlCommand(document, "/api/v2/buildinfo", "get"),
    `curl -X GET "$(coder whoami -o json | jq -r '.[0].url')/api/v2/buildinfo"`,
  );
});

test("another auth scheme gets a placeholder, never the session token", () => {
  assert.equal(
    curlCommand(document, "/scim/v2/Users", "get"),
    [
      `curl -X GET "$(coder whoami -o json | jq -r '.[0].url')/scim/v2/Users" \\`,
      `  -H "Authorization: {Authorization}"`,
    ].join("\n"),
  );
});

test("single quotes in a body example are escaped for the shell", () => {
  const withQuote = {
    ...document,
    paths: {
      "/api/v2/users": {
        post: {
          requestBody: { content: { "application/json": { example: { note: "it's" } } } },
          responses: { "201": { description: "Created" } },
        },
      },
    },
  };
  assert.match(
    curlCommand(withQuote, "/api/v2/users", "post"),
    /-d '\{\n {2}"note": "it'\\''s"\n\}'$/,
  );
});

test("a body of only optional fields shows the first three instead of {}", () => {
  const optional = {
    ...document,
    paths: {
      "/api/v2/templates/{template}": {
        patch: {
          parameters: [{ name: "template", in: "path", required: true }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    a: { type: "boolean" },
                    b: { type: "integer" },
                    c: { type: "string" },
                    d: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "OK" } },
        },
      },
    },
  };
  assert.match(
    curlCommand(optional, "/api/v2/templates/{template}", "patch"),
    /-d '\{\n {2}"a": true,\n {2}"b": 0,\n {2}"c": "string"\n\}'$/,
  );
});

test("a Content-Type header parameter replaces the declared media type", () => {
  const upload = {
    ...document,
    paths: {
      "/api/v2/files": {
        post: {
          security: [{ CoderSessionToken: [] }],
          parameters: [{ name: "Content-Type", in: "header", required: true }],
          requestBody: {
            content: { "application/x-www-form-urlencoded": { schema: { type: "object" } } },
          },
          responses: { "201": { description: "Created" } },
        },
      },
    },
  };
  assert.equal(
    curlCommand(upload, "/api/v2/files", "post"),
    [
      `curl -X POST "$(coder whoami -o json | jq -r '.[0].url')/api/v2/files" \\`,
      `  -H "Coder-Session-Token: $(coder login token)" \\`,
      `  -H "Content-Type: {Content-Type}" \\`,
      `  --data-binary "@{file}"`,
    ].join("\n"),
  );
});

test("the sample becomes the operation's only code sample without changing the input", () => {
  const before = JSON.stringify(document);
  const out = withCurlSample(document, "/api/v2/buildinfo", "get");
  assert.equal(JSON.stringify(document), before);
  const samples = JSON.parse(JSON.stringify(out)).paths["/api/v2/buildinfo"].get["x-codeSamples"];
  assert.deepEqual(samples, [
    {
      id: "curl",
      lang: "bash",
      label: "cURL",
      source: `curl -X GET "$(coder whoami -o json | jq -r '.[0].url')/api/v2/buildinfo"`,
    },
  ]);
});
