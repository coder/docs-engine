import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { type ApiDocumentHistory, type DocSource, HTTP_METHODS } from "@coder/docs-config";
import { SWAGGER_PATH, createLocalTreeProvider } from "@coder/docs-sources";
import { createProcessor } from "@mdx-js/mdx";
import {
  apiReferenceRoutes,
  applyOpenApiReference,
  assertConvertedDocument,
} from "./openapi-reference.js";

const fixture = JSON.parse(
  await readFile(
    new URL("../../../apps/docs/fixtures/openapi/swagger.json", import.meta.url),
    "utf8",
  ),
);

const DEPRECATED_ROUTE = "reference/api/workspaces/create-user-workspace-by-organization";
const DEPRECATED_PATH = "/api/v2/organizations/{organization}/members/{user}/workspaces";

// The fixture's deprecated operation is left out, so the other tests see a corpus with none.
const swagger = structuredClone(fixture);
delete swagger.paths[DEPRECATED_PATH];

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

test("a converted document with an external $ref is rejected before it can reach the renderer", async () => {
  const { reference } = await applyOpenApiReference(source, swagger);
  await assertConvertedDocument(reference.document);
  for (const ref of ["https://example.com/schema.json", "/etc/passwd", "../x.json"]) {
    const hostile = structuredClone(reference.document);
    const schemas = (hostile.components as { schemas: Record<string, unknown> }).schemas;
    schemas["codersdk.User"] = { $ref: ref };
    await assert.rejects(
      assertConvertedDocument(hostile),
      /the converted OpenAPI document: \$ref at \/components\/schemas\/codersdk\.User\/\$ref is not an in-document reference/,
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

test("a schema name with a pipe or a backtick stays inside its table cell", async () => {
  const tricky = structuredClone(swagger);
  tricky.definitions["a|b`c"] = { type: "object" };
  const { source: out } = await applyOpenApiReference(source, tricky);
  const page = out.files.find((file) => file.path === "reference/api/schemas.md")?.content ?? "";
  const row = page.split("\n").find((line) => line.includes("a_b_c"));
  assert.equal(row, "| `a_b_c` | Not used by a documented endpoint |");
});

test("the undeclared CoderProvisionerKey scheme is defined as the header coderd reads", async () => {
  const doc = structuredClone(swagger);
  doc.paths["/api/v2/users/{user}"].get.security = [{ CoderProvisionerKey: [] }];
  doc.paths["/api/v2/users"].post.security = [{ Undeclared: [] }];
  const { reference } = await applyOpenApiReference(source, doc);
  const { document: converted, warnings } = reference;
  const components = converted.components as { securitySchemes: Record<string, unknown> };
  assert.deepEqual(components.securitySchemes.CoderProvisionerKey, {
    type: "apiKey",
    in: "header",
    name: "Coder-Provisioner-Daemon-Key",
  });
  const paths = converted.paths as Record<string, Record<string, { security?: unknown }>>;
  assert.deepEqual(paths["/api/v2/users/{user}"]?.get?.security, [{ CoderProvisionerKey: [] }]);
  assert.deepEqual(paths["/api/v2/users"]?.post?.security, []);
  assert.ok(warnings.some((warning) => warning.includes("Undeclared is not defined")));
  assert.ok(!warnings.some((warning) => warning.includes("CoderProvisionerKey")));
});

function retagged(changes: { tag?: string; summary?: string }[]) {
  const doc = structuredClone(swagger);
  const ops = [
    doc.paths["/api/v2/workspaces"].get,
    doc.paths["/api/v2/users"].post,
    doc.paths["/api/v2/users/{user}"].get,
  ];
  changes.forEach((change, index) => {
    if (change.tag !== undefined) ops[index].tags = [change.tag];
    if (change.summary !== undefined) ops[index].summary = change.summary;
  });
  return doc;
}

test("two tags that differ only in case or punctuation fail instead of overwriting each other", async () => {
  await assert.rejects(
    applyOpenApiReference(source, retagged([{ tag: "Templates" }, { tag: "templates" }])),
    /reference\/api\/templates\.md is generated twice/,
  );
});

test("a tag named Schemas or Index fails instead of replacing the schemas or landing page", async () => {
  await assert.rejects(
    applyOpenApiReference(source, retagged([{ tag: "Schemas" }])),
    /reference\/api\/schemas\.md is generated twice/,
  );
  await assert.rejects(
    applyOpenApiReference(source, retagged([{ tag: "Index" }])),
    /reference\/api\/index\.md is generated twice/,
  );
});

test("an operation summarised as Index fails instead of taking its tag page's route", async () => {
  await assert.rejects(
    applyOpenApiReference(source, retagged([{}, { summary: "Index" }])),
    /reference\/api\/users\/index\.md and reference\/api\/users\.md share the route reference\/api\/users/,
  );
});

test("a tag or summary with nothing to slug fails instead of writing a nameless page", async () => {
  await assert.rejects(
    applyOpenApiReference(source, retagged([{ tag: "!!!" }])),
    /tag "!!!" has no characters to name its page by/,
  );
  await assert.rejects(
    applyOpenApiReference(source, retagged([{ summary: "!!!" }])),
    /summary "!!!" has no characters to name its page by/,
  );
});

function inlineCode(markdown: string): string[] {
  const values: string[] = [];
  const visit = (node: { type: string; value?: string; children?: unknown[] }) => {
    if (node.type === "inlineCode" && node.value !== undefined) values.push(node.value);
    for (const child of node.children ?? []) visit(child as typeof node);
  };
  visit(createProcessor({ format: "md" }).parse(markdown.replace(/^---\n[\s\S]*?\n---\n/, "")));
  return values;
}

test("a path with a backtick stays one code span on its tag page and its own page", async () => {
  const odd = structuredClone(swagger);
  odd.paths["/api/v2/a`b``c"] = odd.paths["/api/v2/workspaces"];
  delete odd.paths["/api/v2/workspaces"];
  const { source: out } = await applyOpenApiReference(source, odd);
  const page = (path: string) => out.files.find((file) => file.path === path)?.content ?? "";
  for (const path of ["reference/api/workspaces.md", "reference/api/workspaces/list-workspaces.md"])
    assert.deepEqual(inlineCode(page(path)), ["GET /api/v2/a`b``c"], path);
});

const withLanding = (content: string): DocSource => ({
  ...source,
  files: source.files.map((file) =>
    file.path === "reference/api/index.md" ? { ...file, content } : file,
  ),
});

const landingPage = (out: DocSource): string =>
  out.files.find((file) => file.path === "reference/api/index.md")?.content ?? "";

test("the landing page gets the environment setup section before its first section", async () => {
  const { source: out, reference } = await applyOpenApiReference(
    withLanding(
      "# REST API\n\nIntro.\n\n```md\n## Not a heading\n```\n\n## Quickstart\n\nSteps.\n",
    ),
    swagger,
  );
  const page = landingPage(out);
  const setup = page.indexOf("## Set up your environment");
  assert.ok(setup > page.indexOf("## Not a heading"), "a heading in a code fence is not a section");
  assert.ok(setup < page.indexOf("## Quickstart"));
  assert.match(page, /export CODER_URL="\$\(coder whoami -o json \| jq -r '\.\[0\]\.url'\)"/);
  assert.match(page, /export CODER_SESSION_TOKEN="\$\(coder login token\)"/);
  assert.match(page, /coder tokens create --name/);
  assert.equal(reference.landing.setupId, "set-up-your-environment");
});

test("the setup section is appended to a landing page with no sections", async () => {
  const { source: out } = await applyOpenApiReference(source, swagger);
  assert.match(landingPage(out), /^# REST API\n\n## Set up your environment\n/);
});

test("the landing sections follow the sidebar's tag order, one card per operation", async () => {
  const { reference } = await applyOpenApiReference(source, swagger);
  assert.equal(reference.landing.route, "reference/api");
  assert.deepEqual(reference.landing.sections, [
    {
      title: "Users",
      id: "users",
      route: "reference/api/users",
      operations: [
        {
          route: "reference/api/users/create-new-user",
          title: "Create new user",
          method: "post",
          path: "/api/v2/users",
        },
        {
          route: "reference/api/users/get-user-by-name",
          title: "Get user by name",
          method: "get",
          path: "/api/v2/users/{user}",
        },
      ],
    },
    {
      title: "Workspaces",
      id: "workspaces",
      route: "reference/api/workspaces",
      description: "Create, list, and manage workspaces.",
      operations: [
        {
          route: "reference/api/workspaces/list-workspaces",
          title: "List workspaces",
          method: "get",
          path: "/api/v2/workspaces",
          description: "Returns the workspaces the caller can read, filtered by the search query.",
        },
      ],
    },
  ]);
});

test("a card's description is the first sentence of the operation's, as plain text", async () => {
  const long = structuredClone(swagger);
  long.paths["/api/v2/workspaces"].get.description =
    "Lists [workspaces](https://example.com) with `q`.\nMore detail.\n\nSecond paragraph.";
  const { reference } = await applyOpenApiReference(source, long);
  const op = reference.landing.sections[1]?.operations[0];
  assert.equal(op?.description, "Lists workspaces with q.");
});

test("a description that opens with a long run of [ takes no longer than an ordinary one", async () => {
  const hostile = structuredClone(swagger);
  hostile.paths["/api/v2/workspaces"].get.description = "[".repeat(100_000);
  const started = performance.now();
  const { reference } = await applyOpenApiReference(source, hostile);
  assert.ok(performance.now() - started < 1000, `took ${performance.now() - started} ms`);
  assert.ok((reference.landing.sections[1]?.operations[0]?.description?.length ?? 0) <= 201);
});

test("section ids never repeat a heading the landing page already has", async () => {
  const { reference } = await applyOpenApiReference(
    withLanding("# REST API\n\n## Users\n\n## Set up your environment\n"),
    swagger,
  );
  assert.equal(reference.landing.setupId, "set-up-your-environment");
  assert.equal(reference.landing.sections[0]?.id, "users-1");
  assert.equal(reference.landing.sections[1]?.id, "workspaces");
});

test("a tag named for a Next.js bootstrap global gets a protected section id, and two tags cannot collide on it", async () => {
  const { reference } = await applyOpenApiReference(
    source,
    retagged([{ tag: "__next_f" }, { tag: "user-content-__next_f" }, { tag: "__NEXT_DATA__" }]),
  );
  const idOf = (title: string) =>
    reference.landing.sections.find((section) => section.title === title)?.id;
  assert.equal(idOf("__next_f"), "user-content-__next_f");
  assert.equal(idOf("user-content-__next_f"), "user-content-__next_f-1");
  assert.equal(idOf("__NEXT_DATA__"), "user-content-__next_data__");
});

test("the appended setup section follows the page's text, not its trailing blank lines", async () => {
  const { source: out } = await applyOpenApiReference(
    withLanding(`# REST API\n\nIntro.\n\n\n \n`),
    swagger,
  );
  assert.match(landingPage(out), /Intro\.\n\n## Set up your environment\n/);
});

test("an older document's basePath is folded into its paths, as newer documents write them", async () => {
  const old = structuredClone(swagger);
  old.basePath = "/api/v2";
  old.paths = Object.fromEntries(
    Object.entries(old.paths).map(([route, item]) => [route.replace(/^\/api\/v2/, ""), item]),
  );
  const { reference } = await applyOpenApiReference(source, old);
  assert.deepEqual(reference.operations["reference/api/users/get-user-by-name"], {
    method: "get",
    path: "/api/v2/users/{user}",
  });
  assert.ok(Object.keys(reference.document.paths as object).every((p) => p.startsWith("/api/v2/")));
});

test("the schemas page's rows name each schema and the operation page that shows it", async () => {
  const { reference } = await applyOpenApiReference(source, swagger);
  assert.equal(reference.schemas.route, "reference/api/schemas");
  const byName = new Map(reference.schemas.rows.map((row) => [row.name, row]));
  assert.deepEqual(byName.get("codersdk.Workspace"), {
    name: "codersdk.Workspace",
    operation: { title: "List workspaces", route: "reference/api/workspaces/list-workspaces" },
  });
  assert.equal(reference.schemas.rows.length, Object.keys(swagger.definitions).length);
});

test("a basePath's trailing slashes are dropped, and a root basePath adds nothing", async () => {
  for (const [basePath, expected] of [
    ["/api/v2//", "/api/v2/users/{user}"],
    ["/", "/users/{user}"],
  ] as const) {
    const old = structuredClone(swagger);
    old.basePath = basePath;
    old.paths = Object.fromEntries(
      Object.entries(old.paths).map(([route, item]) => [route.replace(/^\/api\/v2/, ""), item]),
    );
    const { reference } = await applyOpenApiReference(source, old);
    assert.equal(reference.operations["reference/api/users/get-user-by-name"]?.path, expected);
  }
});

test("section ids follow the ids the landing page renders, not its heading source", async () => {
  const { reference } = await applyOpenApiReference(
    withLanding("# REST API\n\n### _Users_\n\n   ## <kbd>Workspaces</kbd>\n"),
    swagger,
  );
  assert.equal(reference.landing.setupId, "set-up-your-environment");
  assert.equal(reference.landing.sections[0]?.id, "users-1");
  assert.equal(reference.landing.sections[1]?.id, "workspaces-1");
});

function pageContent(files: { path: string; content: string }[], path: string): string {
  return files.find((file) => file.path === path)?.content ?? "";
}

test("a tag lists its deprecated operations last, in the sidebar, the tag page and the cards", async () => {
  const doc = structuredClone(swagger);
  doc.paths["/api/v2/users"].post.deprecated = true;
  const { source: out, reference } = await applyOpenApiReference(source, doc);
  const users = out.manifest.routes[0]?.children?.find((c) => c.title === "Users");
  assert.deepEqual(
    users?.children?.map((c) => c.path),
    ["./reference/api/users/get-user-by-name.md", "./reference/api/users/create-new-user.md"],
  );
  const links = pageContent(out.files, "reference/api/users.md")
    .split("\n")
    .filter((line) => line.startsWith("- ["))
    .map((line) => line.slice(3, line.indexOf("](")));
  assert.deepEqual(links, ["Get user by name", "Create new user"]);
  const section = reference.landing.sections.find((s) => s.title === "Users");
  assert.deepEqual(
    section?.operations.map((op) => op.title),
    ["Get user by name", "Create new user"],
  );
});

test("deprecated operations keep the relative order of the rest, with a deprecated one in the middle", async () => {
  const doc = structuredClone(swagger);
  const get = doc.paths["/api/v2/users/{user}"].get;
  doc.paths["/api/v2/other"] = {
    get: { ...structuredClone(get), summary: "Third", operationId: "third" },
  };
  doc.paths["/api/v2/users"].post.deprecated = true;
  const { reference } = await applyOpenApiReference(source, doc);
  const section = reference.landing.sections.find((s) => s.title === "Users");
  assert.deepEqual(
    section?.operations.map((op) => op.title),
    ["Get user by name", "Third", "Create new user"],
  );
});

test("sorting deprecated operations last changes no URL and drops no operation", async () => {
  const { reference } = await applyOpenApiReference(source, fixture);
  assert.deepEqual(Object.keys(reference.operations).sort(), [
    "reference/api/users/create-new-user",
    "reference/api/users/get-user-by-name",
    DEPRECATED_ROUTE,
    "reference/api/workspaces/list-workspaces",
  ]);
  const workspaces = reference.landing.sections.find((s) => s.title === "Workspaces");
  assert.deepEqual(
    workspaces?.operations.map((op) => op.route),
    ["reference/api/workspaces/list-workspaces", DEPRECATED_ROUTE],
  );
});

test("only a deprecated operation page and card carry the deprecated flag", async () => {
  const { source: out, reference } = await applyOpenApiReference(source, fixture);
  assert.match(
    pageContent(out.files, `${DEPRECATED_ROUTE}.md`),
    /^---\ntitle: "Create user workspace by organization"\n_openapi:\n {2}method: post\n {2}deprecated: true\n---\n/,
  );
  assert.doesNotMatch(
    pageContent(out.files, "reference/api/users/create-new-user.md"),
    /deprecated: /,
  );
  const flags = reference.landing.sections.flatMap((s) =>
    s.operations.map((op) => [op.route, op.deprecated === true]),
  );
  assert.deepEqual(
    flags.filter(([, deprecated]) => deprecated),
    [[DEPRECATED_ROUTE, true]],
  );
  for (const section of reference.landing.sections) {
    for (const op of section.operations) {
      if (op.route !== DEPRECATED_ROUTE) assert.ok(!("deprecated" in op), op.route);
    }
  }
});

test("a tag page's source keeps its Markdown list of operations, and its section names the page", async () => {
  const { source: out, reference } = await applyOpenApiReference(source, fixture);
  const lines = pageContent(out.files, "reference/api/workspaces.md").split("\n");
  assert.deepEqual(
    lines.filter((line) => line.startsWith("- [")),
    [
      "- [List workspaces](./workspaces/list-workspaces.md): `GET /api/v2/workspaces`",
      `- [Create user workspace by organization](./workspaces/create-user-workspace-by-organization.md): \`POST ${DEPRECATED_PATH}\``,
    ],
  );
  const section = reference.landing.sections.find((s) => s.title === "Workspaces");
  assert.equal(section?.route, "reference/api/workspaces");
  assert.deepEqual(
    section?.operations.map((op) => op.path),
    ["/api/v2/workspaces", DEPRECATED_PATH],
  );
});

test("a tag's description reaches its section as plain text, paragraph by paragraph", async () => {
  const doc = structuredClone(swagger);
  doc.tags[0].description =
    "Manage [workspaces](https://example.com) with `q`.\n\nSecond *paragraph*.";
  const { reference } = await applyOpenApiReference(source, doc);
  const section = reference.landing.sections.find((s) => s.title === "Workspaces");
  assert.equal(section?.description, "Manage workspaces with q.\n\nSecond paragraph.");
  const users = reference.landing.sections.find((s) => s.title === "Users");
  assert.ok(!("description" in (users ?? {})));
});

test("a tag's description is bounded before its link patterns run", async () => {
  const doc = structuredClone(swagger);
  doc.tags[0].description = `${"[".repeat(50_000)}\n\n${Array.from({ length: 30 }, (_, i) => `P${i}`).join("\n\n")}`;
  const { reference } = await applyOpenApiReference(source, doc);
  const section = reference.landing.sections.find((s) => s.title === "Workspaces");
  const paragraphs = section?.description?.split("\n\n") ?? [];
  assert.equal(paragraphs[0]?.length, 2000);
  assert.equal(paragraphs.length, 20);
});

/** A history of Swagger documents, newest first; the oldest added the file. */
function swaggerHistory(revisions: { date: string; document: unknown }[]): ApiDocumentHistory {
  const texts = new Map(
    revisions.map(({ document }, index) => [
      `${index}`.padStart(40, "b"),
      JSON.stringify(document),
    ]),
  );
  return {
    revisions: revisions.map(({ date }, index) => ({
      commit: `${index}`.padStart(40, "c"),
      date,
      blob: `${index}`.padStart(40, "b"),
    })),
    complete: true,
    read: async (blobs) => blobs.map((blob) => texts.get(blob) ?? ""),
  };
}

const dated = (overrides: Partial<DocSource> = {}): DocSource => ({
  ...source,
  lastModified: new Map([
    ["reference/api/index.md", "2026-01-15T00:00:00Z"],
    ["reference/api/users.md", "2020-01-01T00:00:00Z"],
    ["reference/api/schemas.md", "2020-01-01T00:00:00Z"],
  ]),
  ...overrides,
});

/** `value` with its own keys, and its nested objects', in reverse order. */
function reversedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reversedKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, child]) => [key, reversedKeys(child)]),
  );
}

for (const historyWorkers of [0, 2]) {
  test(`an operation page dates from the last change to it or a schema it reaches, with ${historyWorkers} workers`, async () => {
    const unrelated = structuredClone(swagger);
    unrelated.definitions["agentsdk.Manifest"].description =
      "Not reached by a documented operation.";
    unrelated.paths["/api/v2/users"] = reversedKeys(unrelated.paths["/api/v2/users"]);
    const reached = structuredClone(unrelated);
    reached.definitions["codersdk.UserStatus"].enum.push("suspended");

    const { source: out, reference } = await applyOpenApiReference(
      dated({
        apiDocumentHistory: swaggerHistory([
          { date: "2026-03-01T00:00:00-05:00", document: reached },
          { date: "2026-02-01T00:00:00Z", document: unrelated },
          { date: "2026-01-01T00:00:00+02:00", document: swagger },
        ]),
      }),
      reached,
      { historyWorkers },
    );
    const dates = Object.fromEntries(out.lastModified ?? []);
    assert.equal(dates["reference/api/users/create-new-user.md"], "2026-03-01T00:00:00-05:00");
    assert.equal(dates["reference/api/users/get-user-by-name.md"], "2026-03-01T00:00:00-05:00");
    assert.equal(dates["reference/api/workspaces/list-workspaces.md"], "2026-01-01T00:00:00+02:00");
    // A schema change alters no card, so the tag, schemas and landing cards keep their date.
    assert.equal(dates["reference/api/users.md"], "2026-01-01T00:00:00+02:00");
    assert.equal(dates["reference/api/schemas.md"], "2026-01-01T00:00:00+02:00");
    assert.equal(dates["reference/api/index.md"], "2026-01-15T00:00:00Z", "its own file is newer");
    assert.equal(reference.dating?.dates.size, reference.dating?.pages);
  });
}

test("a description change dates its page and the cards on its tag and landing pages", async () => {
  const edited = structuredClone(swagger);
  edited.paths["/api/v2/users/{user}"].get.description = "Returns one user. Look it up by name.";
  const { source: out } = await applyOpenApiReference(
    dated({
      apiDocumentHistory: swaggerHistory([
        { date: "2026-04-01T00:00:00Z", document: edited },
        { date: "2026-01-01T00:00:00Z", document: swagger },
      ]),
    }),
    edited,
    { historyWorkers: 0 },
  );
  const dates = Object.fromEntries(out.lastModified ?? []);
  assert.equal(dates["reference/api/users/get-user-by-name.md"], "2026-04-01T00:00:00Z");
  assert.equal(dates["reference/api/users.md"], "2026-04-01T00:00:00Z");
  assert.equal(dates["reference/api/index.md"], "2026-04-01T00:00:00Z");
  assert.equal(dates["reference/api/users/create-new-user.md"], "2026-01-01T00:00:00Z");
  assert.equal(dates["reference/api/workspaces.md"], "2026-01-01T00:00:00Z");
});

test("without the document's history a generated page keeps no date, not its Markdown file's", async () => {
  const { source: out, reference } = await applyOpenApiReference(dated(), swagger);
  assert.equal(reference.dating, undefined);
  for (const file of [
    "reference/api/index.md",
    "reference/api/users.md",
    "reference/api/schemas.md",
    "reference/api/users/create-new-user.md",
  ]) {
    assert.equal(out.lastModified?.has(file), false, file);
  }
});

const execFileAsync = promisify(execFile);

/** A coder/coder-shaped repository whose Swagger document changes once per dated commit. */
async function swaggerRepo(commits: { date: string; document: unknown }[]): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), "openapi-dates-"));
  const git = (date: string, ...args: string[]) =>
    execFileAsync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } },
    );
  await git("2026-01-01T00:00:00Z", "init", "-q", "-b", "main");
  for (const file of source.files) {
    await mkdir(dirname(join(repo, "docs", file.path)), { recursive: true });
    await writeFile(join(repo, "docs", file.path), file.content);
  }
  await writeFile(join(repo, "docs", "manifest.json"), JSON.stringify(source.manifest));
  await mkdir(join(repo, dirname(SWAGGER_PATH)), { recursive: true });
  for (const { date, document } of commits) {
    await writeFile(join(repo, SWAGGER_PATH), JSON.stringify(document, null, 2));
    await git(date, "add", "-A");
    await git(date, "commit", "-q", "-m", date);
  }
  return repo;
}

async function datedFrom(checkout: string) {
  const version = { id: "main", label: "main", ref: "main", latest: true };
  const loaded = await createLocalTreeProvider({
    docsRoot: join(checkout, "docs"),
    version,
    lastModified: true,
    apiDocument: SWAGGER_PATH,
  }).loadVersion(version);
  const { source: out, reference } = await applyOpenApiReference(loaded, loaded.apiDocument, {
    historyWorkers: 0,
  });
  return { dates: Object.fromEntries(out.lastModified ?? []), dating: reference.dating };
}

test("the pages date from a git repository's history, and a shallow clone leaves older ones undated", async () => {
  const unrelated = structuredClone(swagger);
  unrelated.definitions["agentsdk.Manifest"].description = "Not reached by a documented operation.";
  const reached = structuredClone(unrelated);
  reached.definitions["codersdk.UserStatus"].enum.push("suspended");
  const repo = await swaggerRepo([
    { date: "2026-01-01T00:00:00+02:00", document: swagger },
    { date: "2026-02-01T00:00:00Z", document: unrelated },
    { date: "2026-03-01T00:00:00-05:00", document: reached },
  ]);
  try {
    const full = await datedFrom(repo);
    assert.equal(full.dates["reference/api/users/create-new-user.md"], "2026-03-01T00:00:00-05:00");
    assert.equal(
      full.dates["reference/api/workspaces/list-workspaces.md"],
      "2026-01-01T00:00:00+02:00",
    );
    assert.equal(full.dates["reference/api/index.md"], "2026-01-01T00:00:00+02:00");
    assert.equal(full.dating?.stoppedAt, undefined);

    const shallow = join(repo, "shallow");
    await execFileAsync("git", ["clone", "-q", "--depth", "2", `file://${repo}`, shallow]);
    const cut = await datedFrom(shallow);
    assert.equal(cut.dates["reference/api/users/create-new-user.md"], "2026-03-01T00:00:00-05:00");
    assert.equal(cut.dates["reference/api/workspaces/list-workspaces.md"], undefined);
    assert.equal(cut.dating?.stoppedAt, "boundary");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

const ok = () => ({ responses: { "200": { description: "OK" } } });
const routesSwagger = {
  swagger: "2.0",
  info: { title: "Coder API", version: "2.0" },
  basePath: "/api/v2",
  paths: {
    "/things": { get: { ...ok(), tags: ["Things"], summary: "List things" } },
    "/things/all": { get: { ...ok(), tags: ["Things"], summary: "List things" } },
    "/things/{id}": {
      get: {
        ...ok(),
        tags: ["Things"],
        summary: "Get thing - by ID",
        parameters: [{ name: "id", in: "path", required: true, type: "string" }],
      },
    },
    "/other": { post: { ...ok(), tags: ["Other Things"], summary: "Make thing" } },
    "/untagged": { get: ok() },
    "/hidden": {
      get: { ...ok(), tags: ["Things"], summary: "Hidden", "x-apidocgen": { skip: true } },
    },
  },
};

test("apiReferenceRoutes lists the operation pages applyOpenApiReference generates", async () => {
  const { reference } = await applyOpenApiReference(source, fixture);
  const routes = await apiReferenceRoutes(fixture);
  assert.deepEqual(
    Object.fromEntries(routes.map(({ route, method, path }) => [route, { method, path }])),
    reference.operations,
  );
  assert.equal(routes.length, Object.keys(reference.operations).length);
  const paths: Record<
    string,
    Partial<Record<string, { "x-apidocgen"?: { skip?: boolean } }>>
  > = fixture.paths;
  const documentOrder = Object.entries(paths).flatMap(([path, item]) =>
    HTTP_METHODS.filter((method) => item[method] && item[method]["x-apidocgen"]?.skip !== true).map(
      (method) => `${method} ${path}`,
    ),
  );
  assert.deepEqual(
    routes.map(({ method, path }) => `${method} ${path}`),
    documentOrder,
  );
});

test("apiReferenceRoutes numbers repeated summaries in document order and collapses separator runs", async () => {
  assert.deepEqual(await apiReferenceRoutes(routesSwagger), [
    { route: "reference/api/things/list-things", method: "get", path: "/api/v2/things" },
    { route: "reference/api/things/list-things-1", method: "get", path: "/api/v2/things/all" },
    { route: "reference/api/things/get-thing-by-id", method: "get", path: "/api/v2/things/{id}" },
    { route: "reference/api/otherthings/make-thing", method: "post", path: "/api/v2/other" },
    { route: "reference/api/general/get-apiv2untagged", method: "get", path: "/api/v2/untagged" },
  ]);
});

test("apiReferenceRoutes refuses two operations whose pages share a route", async () => {
  const clash = structuredClone(routesSwagger);
  clash.paths["/things/all"].get.summary = "Get thing by ID";
  await assert.rejects(
    apiReferenceRoutes(clash),
    /share the route reference\/api\/things\/get-thing-by-id/,
  );
});

test("apiReferenceRoutes refuses an operation page that would take its tag page's route", async () => {
  const index = structuredClone(routesSwagger);
  index.paths["/things/all"].get.summary = "Index";
  await assert.rejects(apiReferenceRoutes(index), /share the route reference\/api\/things$/);
});
