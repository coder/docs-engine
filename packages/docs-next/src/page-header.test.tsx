import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../test/dom.js";
import { PageHeader } from "./page-header.js";

const MARKDOWN_URL = "/beta-docs/v2.36/admin/users.md";

test("the description and the actions share one row that can wrap", () => {
  const root = renderToFragment(
    <PageHeader description="Manage the people on your deployment." markdownUrl={MARKDOWN_URL} />,
  );
  // One flex row that wraps: the description first, the actions after it and
  // pushed to the right edge, so the body starts higher than with a second row.
  const container = root.firstElementChild;
  assert.equal(container?.tagName, "DIV");
  for (const token of ["flex", "flex-wrap", "border-b"]) {
    assert.ok(container.classList.contains(token), token);
  }
  const description = container.querySelector("p");
  assert.ok(description, "the description renders");
  assert.ok(description.textContent?.includes("Manage the people on your deployment."));
  const actionsButton = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Copy Markdown",
  );
  assert.ok(actionsButton, "the actions render");
  assert.equal(
    description.compareDocumentPosition(actionsButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    Node.DOCUMENT_POSITION_FOLLOWING,
    "description precedes the actions",
  );
  // The description owns the row below desktop and flexes beside the actions from desktop up.
  for (const token of ["mb-0", "basis-full", "lg:flex-1"]) {
    assert.ok(description.classList.contains(token), token);
  }
  // The actions sit beneath the description below desktop and at the right edge from desktop up.
  const actionsRow = [...container.querySelectorAll("div")].find(
    (div) => div.classList.contains("shrink-0") && div.classList.contains("lg:ml-auto"),
  );
  assert.ok(actionsRow, "the actions row carries shrink-0 and lg:ml-auto");
  const allClasses = [...container.querySelectorAll("[class]"), container].flatMap((el) => [
    ...el.classList,
  ]);
  assert.ok(!allClasses.includes("ml-auto"), "never right-aligned below desktop");
  assert.equal(container.querySelector("[style]"), null);
  assert.equal(container.querySelector("script"), null);
});

test("a page without a description keeps its actions at the right edge on desktop", () => {
  const root = renderToFragment(<PageHeader markdownUrl={MARKDOWN_URL} />);
  assert.equal(root.querySelector("p"), null, "no empty description paragraph");
  assert.ok(
    [...root.querySelectorAll("button")].some((button) => button.textContent === "Copy Markdown"),
  );
  const allClasses = [...root.querySelectorAll("[class]")].flatMap((el) => [...el.classList]);
  assert.ok(allClasses.includes("lg:ml-auto"));
});

test("pageActions: false renders the description alone, as fumadocs styles it", () => {
  const root = renderToFragment(
    <PageHeader description="Air-gapped." markdownUrl={MARKDOWN_URL} options={false} />,
  );
  assert.equal(root.childElementCount, 1);
  const description = root.firstElementChild;
  assert.equal(description?.tagName, "P");
  assert.equal(description.className, "mb-8 text-lg text-fd-muted-foreground");
  assert.equal(description.textContent, "Air-gapped.");
  assert.equal(root.querySelector("button"), null, "no Copy Markdown action renders");
});

test("the page actions are quiet: secondary text, no outline, a filled hover", () => {
  const root = renderToFragment(<PageHeader markdownUrl={MARKDOWN_URL} />);
  const buttons = [...root.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map((button) => button.textContent),
    ["Copy Markdown", "Open"],
  );
  for (const button of buttons) {
    const name = button.textContent;
    assert.ok(!button.classList.contains("border"), `${name} has no outline`);
    for (const token of [
      "bg-transparent",
      "text-fd-muted-foreground",
      "hover:bg-fd-accent",
      "hover:text-fd-accent-foreground",
    ]) {
      assert.ok(button.classList.contains(token), `${name}: ${token}`);
    }
  }
});
