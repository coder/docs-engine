import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../../test/dom.js";
import { createOpenApiRenderBody } from "./index.js";
import type { OpenApiLanding } from "@coder/docs-config/client";
import { ApiLanding } from "./landing.js";

const landing: OpenApiLanding = {
  route: "reference/api",
  setupId: "set-up-your-environment",
  sections: [
    {
      title: "Users",
      id: "users",
      operations: [
        { route: "reference/api/users/create-new-user", title: "Create new user", method: "post" },
        {
          route: "reference/api/users/get-user-by-name",
          title: "Get user by name",
          method: "get",
          description: "Returns one user.",
        },
      ],
    },
    {
      title: "Workspaces",
      id: "workspaces",
      operations: [
        { route: "reference/api/workspaces/delete", title: "Delete workspace", method: "delete" },
      ],
    },
  ],
};

const hrefFor = (route: string) => `/beta-docs/${route}/`;

const CARDS = ".coder-api-cards > [data-card]";

test("each tag is a section heading with a card per operation, in order", () => {
  const page = renderToFragment(<ApiLanding sections={landing.sections} hrefFor={hrefFor} />);
  assert.deepEqual(
    [...page.querySelectorAll("h2")].map((h2) => [h2.id, h2.querySelector("a")?.textContent]),
    [
      ["users", "Users"],
      ["workspaces", "Workspaces"],
    ],
  );
  const cards = [...page.querySelectorAll(CARDS)];
  assert.deepEqual(
    cards.map((card) => {
      const link = card.querySelector("h3 a");
      return {
        href: link?.getAttribute("href"),
        name: link?.textContent,
        badge: link?.querySelector("span.font-mono")?.textContent,
        description: card.querySelector("p")?.textContent ?? null,
      };
    }),
    [
      {
        href: "/beta-docs/reference/api/users/create-new-user/",
        name: "Create new user POST",
        badge: "POST",
        description: null,
      },
      {
        href: "/beta-docs/reference/api/users/get-user-by-name/",
        name: "Get user by name GET",
        badge: "GET",
        description: "Returns one user.",
      },
      {
        href: "/beta-docs/reference/api/workspaces/delete/",
        name: "Delete workspace DELETE",
        badge: "DELETE",
        description: null,
      },
    ],
  );
});

test("an operation without a page gets no card rather than a dead link", () => {
  const page = renderToFragment(
    <ApiLanding
      sections={landing.sections}
      hrefFor={(route) => (route.endsWith("delete") ? undefined : hrefFor(route))}
    />,
  );
  assert.equal(page.querySelectorAll(CARDS).length, 2);
  assert.equal(page.querySelectorAll("a:not([href])").length, 0);
});

test("the landing route gets the cards after its body and their headings in its TOC", async () => {
  const renderBody = createOpenApiRenderBody(async () => ({
    document: {},
    operations: {},
    anchors: {},
    schemas: { route: "reference/api/schemas", rows: [] },
    landing,
  }));
  const result = await renderBody({ versionId: undefined, slugs: ["reference", "api"], hrefFor });
  assert.equal(result?.replace, undefined, "the page's own Markdown stays");
  assert.deepEqual(result?.toc, [
    { title: "Users", url: "#users", depth: 2 },
    { title: "Workspaces", url: "#workspaces", depth: 2 },
  ]);
  const after = renderToFragment(result?.after);
  assert.equal(after.querySelectorAll(CARDS).length, 3);
});

test("a protected section id is the heading id and the TOC link, unchanged", async () => {
  const reserved: OpenApiLanding = {
    ...landing,
    sections: [{ title: "__next_f", id: "user-content-__next_f", operations: [] }],
  };
  const renderBody = createOpenApiRenderBody(async () => ({
    document: {},
    operations: {},
    anchors: {},
    schemas: { route: "reference/api/schemas", rows: [] },
    landing: reserved,
  }));
  const result = await renderBody({ versionId: undefined, slugs: ["reference", "api"], hrefFor });
  assert.deepEqual(
    result?.toc?.map((entry) => entry.url),
    ["#user-content-__next_f"],
  );
  const after = renderToFragment(result?.after);
  assert.deepEqual(
    [...after.querySelectorAll("h2")].map((h2) => h2.id),
    ["user-content-__next_f"],
  );
});

const deprecatedSections: OpenApiLanding["sections"] = [
  {
    title: "Workspaces",
    id: "workspaces",
    operations: [
      {
        route: "reference/api/workspaces/list-workspaces",
        title: "List workspaces",
        method: "get",
      },
      {
        route: "reference/api/workspaces/create-user-workspace-by-organization",
        title: "Create user workspace by organization",
        method: "post",
        deprecated: true,
      },
    ],
  },
];

test("a deprecated operation's card is last and carries a visible Deprecated label", () => {
  const page = renderToFragment(<ApiLanding sections={deprecatedSections} hrefFor={hrefFor} />);
  const cards = [...page.querySelectorAll(CARDS)];
  assert.equal(cards[0]?.querySelector("h3 a")?.textContent, "List workspaces GET");
  assert.equal(cards[0]?.querySelector(".docs-deprecated-pill"), null);
  const last = cards[1];
  assert.equal(
    last?.querySelector("h3 a")?.getAttribute("href"),
    "/beta-docs/reference/api/workspaces/create-user-workspace-by-organization/",
  );
  assert.equal(
    last?.querySelector("h3 a .docs-deprecated-pill")?.textContent,
    "Deprecated endpoint",
  );
  assert.equal(last?.querySelector(".docs-deprecated-pill .sr-only")?.textContent, " endpoint");
});
