import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { renderToFragment } from "../../test/dom.js";
import { createOpenApiRenderBody } from "./index.js";
import type { OpenApiSchemaRow } from "@coder/docs-config/client";
import { SchemaTables } from "./schemas.js";

const rows: OpenApiSchemaRow[] = [
  {
    name: "codersdk.User",
    operation: { title: "Get user", route: "reference/api/users/get-user" },
  },
  { name: "codersdk.UserStatus" },
  { name: "codersdk.Workspace", operation: { title: "List workspaces", route: "reference/api/w" } },
  { name: "agentsdk.Manifest", operation: { title: "Get manifest", route: "reference/api/m" } },
  { name: "wsproxysdk.RegisterRequest" },
  { name: "Response" },
];

const hrefFor = (route: string) => `/beta-docs/${route}/`;
const page = () => <SchemaTables rows={rows} hrefFor={hrefFor} />;

test("the server HTML holds every row, in closed package groups, with Other last", () => {
  const html = renderToFragment(page());
  assert.deepEqual(
    [...html.querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent),
    [
      "agentsdk.Manifest",
      "codersdk.User",
      "codersdk.UserStatus",
      "codersdk.Workspace",
      "wsproxysdk.RegisterRequest",
      "Response",
    ],
  );
  const groups = [...html.querySelectorAll("details")];
  assert.deepEqual(
    groups.map((details) => details.querySelector("summary")?.textContent),
    ["agentsdk (1)", "codersdk (3)", "wsproxysdk (1)", "Other (1)"],
  );
  assert.ok(groups.every((details) => !details.open));
  assert.equal(
    html.querySelector('a[href="/beta-docs/reference/api/users/get-user/"]')?.textContent,
    "Get user",
  );
  const input = html.querySelector("input");
  assert.equal(input?.getAttribute("type"), "search");
  assert.equal(
    html.querySelector(`label[for="${input?.id}"]`)?.textContent,
    "Filter schemas by name",
  );
  const count = html.querySelector('[aria-live="polite"]');
  assert.equal(count?.textContent, "6 of 6 schemas");
});

async function mount(t: TestContext) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(page());
  document.body.appendChild(container);
  let root: ReturnType<typeof hydrateRoot> | undefined;
  await act(async () => {
    root = hydrateRoot(container, page());
  });
  t.after(async () => {
    await act(async () => root?.unmount());
    container.remove();
  });
  const input = container.querySelector("input") as HTMLInputElement;
  const type = async (text: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const visibleRows = () =>
    [...container.querySelectorAll("tbody tr")]
      .filter((tr) => !(tr as HTMLElement).hidden)
      .map((tr) => tr.querySelector("td")?.textContent);
  const groups = () =>
    [...container.querySelectorAll("details")].map((details) => ({
      name: details.querySelector("summary")?.textContent,
      open: details.open,
      hidden: details.hidden,
    }));
  const count = () => container.querySelector('[aria-live="polite"]')?.textContent;
  const empty = () => container.querySelector("[data-schema-empty]") as HTMLElement | null;
  return { type, visibleRows, groups, count, empty };
}

test("typing narrows the rows by name, case-insensitively, and updates the count", async (t) => {
  const view = await mount(t);
  await view.type("USER");
  assert.deepEqual(view.visibleRows(), ["codersdk.User", "codersdk.UserStatus"]);
  assert.equal(view.count(), "2 of 6 schemas");
  assert.equal(view.empty()?.hidden, true);
});

test("a filter opens the groups with a match and hides the rest; clearing it restores them", async (t) => {
  const view = await mount(t);
  await view.type("request");
  assert.deepEqual(view.groups(), [
    { name: "agentsdk (1)", open: false, hidden: true },
    { name: "codersdk (3)", open: false, hidden: true },
    { name: "wsproxysdk (1)", open: true, hidden: false },
    { name: "Other (1)", open: false, hidden: true },
  ]);
  await view.type("");
  assert.ok(view.groups().every((group) => !group.open && !group.hidden));
  assert.equal(view.visibleRows().length, 6);
  assert.equal(view.count(), "6 of 6 schemas");
});

test("no match shows the empty state and a zero count", async (t) => {
  const view = await mount(t);
  await view.type("nothing-like-this");
  assert.equal(view.count(), "0 of 6 schemas");
  assert.equal(view.empty()?.hidden, false);
  assert.match(view.empty()?.textContent ?? "", /No schema name contains “nothing-like-this”/);
});

test("a group a reader opened stays open after a filter is cleared", async (t) => {
  const view = await mount(t);
  const details = document.querySelectorAll("details")[0] as HTMLDetailsElement;
  details.open = true;
  await view.type("user");
  await view.type("");
  assert.equal(view.groups()[0]?.open, true);
  assert.equal(view.groups()[1]?.open, false);
});

test("the schemas route renders the grouped tables in place of its Markdown table, and keeps the redirect", async () => {
  const renderBody = createOpenApiRenderBody(async () => ({
    document: {},
    operations: {},
    anchors: { "reference/api/schemas": { codersdkuser: "reference/api/users/get-user" } },
    landing: { route: "reference/api", setupId: "set-up-your-environment", sections: [] },
    schemas: { route: "reference/api/schemas", rows },
  }));
  const result = await renderBody({
    versionId: undefined,
    slugs: ["reference", "api", "schemas"],
    hrefFor,
  });
  const body = renderToFragment(result?.replace);
  assert.equal(body.querySelectorAll("tbody tr").length, rows.length);
  assert.ok(result?.after, "the old-anchor redirect still renders");
});
