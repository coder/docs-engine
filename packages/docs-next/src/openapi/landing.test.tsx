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
          description: "Returns one user.",
        },
      ],
    },
    {
      title: "Workspaces",
      id: "workspaces",
      route: "reference/api/workspaces",
      operations: [
        {
          route: "reference/api/workspaces/delete",
          title: "Delete workspace",
          method: "delete",
          path: "/api/v2/workspaces/{workspace}",
        },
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
        description: card.querySelector("p .coder-api-card-text")?.textContent ?? null,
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
    sections: [
      {
        title: "__next_f",
        id: "user-content-__next_f",
        route: "reference/api/next",
        operations: [],
      },
    ],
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
    route: "reference/api/workspaces",
    description: "Create, list, and manage workspaces.",
    operations: [
      {
        route: "reference/api/workspaces/list-workspaces",
        title: "List workspaces",
        method: "get",
        path: "/api/v2/workspaces",
      },
      {
        route: "reference/api/workspaces/create-user-workspace-by-organization",
        title: "Create user workspace by organization",
        method: "post",
        path: "/api/v2/organizations/{organization}/members/{user}/workspaces",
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

test("every landing card shows its route as code beside the description", () => {
  const page = renderToFragment(<ApiLanding sections={landing.sections} hrefFor={hrefFor} />);
  const routes = [...page.querySelectorAll(`${CARDS} code`)].map((code) => code.textContent);
  assert.deepEqual(routes, [
    "/api/v2/users",
    "/api/v2/users/{user}",
    "/api/v2/workspaces/{workspace}",
  ]);
  const described = page.querySelectorAll(CARDS)[1];
  assert.equal(
    described?.querySelector("p")?.textContent,
    "/api/v2/users/{user} Returns one user.",
  );
});

const tagRoute = "reference/api/workspaces";

const tagBody = async (slugs = tagRoute.split("/")) => {
  const renderBody = createOpenApiRenderBody(async () => ({
    document: {},
    operations: {},
    anchors: {},
    schemas: { route: "reference/api/schemas", rows: [] },
    landing: { ...landing, sections: [...landing.sections.slice(0, 1), ...deprecatedSections] },
  }));
  return renderBody({ versionId: undefined, slugs, hrefFor });
};

test("a tag page replaces its Markdown list with the landing's cards, deprecated last", async () => {
  const result = await tagBody();
  const body = renderToFragment(result?.replace);
  assert.equal(body.querySelector("p")?.textContent, "Create, list, and manage workspaces.");
  const cards = [...body.querySelectorAll(CARDS)];
  assert.equal(cards.length, 2);
  const outline = [...body.querySelectorAll("h2, [data-card]")];
  assert.equal(outline[0]?.tagName, "H2");
  assert.ok(outline[0]?.classList.contains("sr-only"));
  assert.equal(outline[0]?.textContent, "Endpoints");
  assert.equal(body.querySelectorAll("h2").length, 1);
  assert.equal(cards[0]?.querySelector("h3 a")?.textContent, "List workspaces GET");
  assert.equal(cards[0]?.querySelector("h3 a span.font-mono")?.textContent, "GET");
  assert.equal(cards[0]?.querySelector("code")?.textContent, "/api/v2/workspaces");
  assert.equal(cards[0]?.querySelector(".docs-deprecated-pill"), null);
  assert.equal(
    cards[1]?.querySelector("code")?.textContent,
    "/api/v2/organizations/{organization}/members/{user}/workspaces",
  );
  assert.equal(
    cards[1]?.querySelector("h3 a .docs-deprecated-pill")?.textContent,
    "Deprecated endpoint",
  );
  assert.equal(body.querySelectorAll("ul, ol, li").length, 0, "no second list");
  assert.equal(renderToFragment(result?.after).querySelectorAll("li, [data-card]").length, 0);
  assert.equal(result?.toc, undefined);
});

test("a tag page links each card to the operation page it always had", async () => {
  const body = renderToFragment((await tagBody())?.replace);
  assert.equal(
    body.querySelectorAll(CARDS)[0]?.querySelector("h3 a")?.getAttribute("href"),
    "/beta-docs/reference/api/workspaces/list-workspaces/",
  );
});

test("a page that is not a tag page keeps its Markdown", async () => {
  assert.equal(await tagBody(["reference", "api", "nothing"]), undefined);
});
