import assert from "node:assert/strict";
import { test } from "node:test";

import type { HastNode } from "./rehype-sanitize-coder-docs.js";
import { rehypeTaskListLabels } from "./rehype-task-list-labels.js";

const element = (
  tagName: string,
  children: HastNode[] = [],
  properties: Record<string, unknown> = {},
): HastNode => ({
  type: "element",
  tagName,
  properties,
  children,
});
const text = (value: string): HastNode => ({ type: "text", value });
const checkbox = (checked = false): HastNode =>
  element("input", [], { type: "checkbox", disabled: true, checked });
const task = (children: HastNode[]): HastNode =>
  element("li", children, { className: ["task-list-item"] });

function render(children: HastNode[]): HastNode {
  const tree: HastNode = { type: "root", children };
  rehypeTaskListLabels()(tree);
  return tree;
}

function findAll(node: HastNode, tagName: string): HastNode[] {
  const own = node.tagName === tagName ? [node] : [];
  return [...own, ...(node.children ?? []).flatMap((child) => findAll(child, tagName))];
}

function textOf(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return String(node.value ?? "");
  return (node.children ?? []).map(textOf).join("");
}

// Shape of remark-gfm's output for docs/ai-coder/agents/tasks-to-chats-migration.md.
test("a tight task item's checkbox is labelled by the item's own text, not its nested list", () => {
  const tree = render([
    element(
      "ul",
      [
        task([
          checkbox(),
          text(" "),
          element("code", [text("POST /chats")]),
          text(" creates a chat"),
          element("ul", [element("li", [text("nested")])]),
        ]),
      ],
      { className: ["contains-task-list"] },
    ),
  ]);
  const [label, ...rest] = findAll(tree, "label");
  assert.equal(rest.length, 0);
  assert.ok(label);
  assert.equal(findAll(label, "input").length, 1);
  assert.equal(textOf(label).trim(), "POST /chats creates a chat");
  assert.equal(findAll(label, "ul").length, 0);
  const item = findAll(tree, "li")[0];
  assert.equal(item?.children?.at(-1)?.tagName, "ul");
});

test("a loose task item's checkbox is labelled inside its paragraph", () => {
  const tree = render([
    element("ul", [
      task([element("p", [checkbox(true), text(" Done already")]), element("p", [text("more")])]),
    ]),
  ]);
  const [first, second] = findAll(tree, "p");
  assert.equal(first?.children?.[0]?.tagName, "label");
  assert.equal(textOf(first?.children?.[0]).trim(), "Done already");
  assert.equal(findAll(first as HastNode, "input")[0]?.properties?.checked, true);
  assert.equal(findAll(second as HastNode, "label").length, 0);
});

test("checkboxes outside task items are left alone", () => {
  assert.equal(findAll(render([element("p", [checkbox(), text(" stray")])]), "label").length, 0);
});

test("the label holds only phrasing content, stopping at any block or MDX flow node", () => {
  const callout: HastNode = {
    type: "mdxJsxFlowElement",
    name: "Callout",
    children: [text("note")],
  };
  const tree = render([
    element("ul", [
      task([checkbox(), text(" Check "), element("a", [text("this")]), callout, text(" after")]),
      task([checkbox(), text(" Terms"), element("dl", [element("dt", [text("Term")])])]),
    ]),
  ]);
  const [first, second] = findAll(tree, "label");
  assert.equal(textOf(first).trim(), "Check this");
  assert.equal(findAll(first as HastNode, "a").length, 1);
  assert.equal(textOf(second).trim(), "Terms");
  assert.equal(findAll(second as HastNode, "dl").length, 0);
});

test("the label keeps inline SVG icons and the other phrasing elements the sanitizer admits", () => {
  const icon = element("svg", [element("path")], { ariaHidden: "true" });
  const tree = render([
    element("ul", [
      task([
        checkbox(),
        text(" "),
        icon,
        element("span", [text("Check mark")]),
        text(" Works "),
        element("strike", [text("old")]),
        text(" "),
        element("tt", [text("flag")]),
        text(" "),
        element("picture", [element("img", [], { alt: "logo" })]),
        element("ruby", [text("漢"), element("rt", [text("kan")])]),
      ]),
    ]),
  ]);
  const [label] = findAll(tree, "label");
  assert.ok(label);
  assert.equal(label.children?.length, 11);
  assert.equal(textOf(label).trim(), "Check mark Works old flag 漢kan");
});
