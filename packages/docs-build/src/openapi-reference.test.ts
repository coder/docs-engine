import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { DocSource } from "@coder/docs-config";
import { applyOpenApiReference } from "./openapi-reference.js";

const swagger = JSON.parse(
  await readFile(
    new URL("../../../apps/docs/fixtures/openapi/swagger.json", import.meta.url),
    "utf8",
  ),
);

const source: DocSource = {
  files: [
    { path: "reference/api/index.md", content: "# REST API\n" },
    { path: "reference/api/users.md", content: "# Users\n\n## Create new user\n" },
    { path: "reference/api/workspaces.md", content: "# Workspaces\n\n## List workspaces\n" },
    { path: "reference/api/schemas.md", content: "# Schemas\n\n## codersdk.User\n" },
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

test("each documented operation gets a page under its tag, named by the old anchor", async () => {
  const { source: out, reference } = await applyOpenApiReference(source, swagger);
  assert.deepEqual(reference.operations, {
    "reference/api/workspaces/list-workspaces": { method: "get", path: "/api/v2/workspaces" },
    "reference/api/users/create-new-user": { method: "post", path: "/api/v2/users" },
    "reference/api/users/get-user-by-name": { method: "get", path: "/api/v2/users/{user}" },
  });
  const paths = out.files.map((file) => file.path).sort();
  assert.ok(paths.includes("reference/api/users/create-new-user.md"));
  assert.ok(!paths.some((p) => p.includes("pprof")), "x-apidocgen skip is honoured");
  const users = out.manifest.routes[0]?.children?.find((c) => c.title === "Users");
  assert.deepEqual(
    users?.children?.map((c) => c.path),
    ["./reference/api/users/create-new-user.md", "./reference/api/users/get-user-by-name.md"],
  );
});

test("each operation page records its method for the sidebar's method badge", async () => {
  const { source: out } = await applyOpenApiReference(source, swagger);
  const page = out.files.find((file) => file.path === "reference/api/users/create-new-user.md");
  assert.match(
    page?.content ?? "",
    /^---\ntitle: "Create new user"\n_openapi:\n {2}method: post\n---\n/,
  );
});

test("old tag and schema anchors redirect to the operation pages", async () => {
  const { reference } = await applyOpenApiReference(source, swagger);
  assert.equal(
    reference.anchors["reference/api/users"]?.["get-user-by-name"],
    "reference/api/users/get-user-by-name",
  );
  assert.equal(
    reference.anchors["reference/api/schemas"]?.["codersdkworkspace"],
    "reference/api/workspaces/list-workspaces",
  );
});

test("the try-it server is the reader's deployment, not the docs site", async () => {
  const { reference } = await applyOpenApiReference(source, swagger);
  assert.deepEqual(reference.document.servers, [
    {
      url: "{deployment}",
      variables: {
        deployment: {
          default: "https://coder.example.com",
          description: "The URL of your Coder deployment",
        },
      },
    },
  ]);
});

test("a Swagger document with an external $ref is rejected before conversion", async () => {
  for (const ref of ["https://example.com/schema.json", "../x.json"]) {
    const hostile = structuredClone(swagger);
    hostile.definitions["codersdk.User"].properties.id = { $ref: ref };
    await assert.rejects(
      applyOpenApiReference(source, hostile),
      /\$ref at \/definitions\/codersdk\.User\/properties\/id\/\$ref is not an in-document reference/,
    );
  }
});

test("summaries are escaped where the tag and schemas pages put them in Markdown", async () => {
  const tricky = structuredClone(swagger);
  tricky.paths["/api/v2/workspaces"].get.summary = "List [all] a|b \\ *workspaces*";
  const { source: out } = await applyOpenApiReference(source, tricky);
  const tagPage = out.files.find((file) => file.path === "reference/api/workspaces.md")?.content;
  assert.match(tagPage ?? "", /- \[List \\\[all\\\] a\\\|b \\\\ \\\*workspaces\\\*\]\(/);
});
