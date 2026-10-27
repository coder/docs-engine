import assert from "node:assert/strict";
import { test } from "node:test";

import { Check, X } from "@phosphor-icons/react/ssr";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type HastNode, ICON_PATHS, rehypeEmojiIcons } from "./rehype-emoji-icons.js";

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

function run(children: HastNode[]): HastNode {
  const tree: HastNode = { type: "root", children };
  rehypeEmojiIcons()(tree);
  return tree;
}

function findAll(node: HastNode, tagName: string): HastNode[] {
  const out: HastNode[] = [];
  if (node.tagName === tagName) out.push(node);
  for (const child of node.children ?? []) {
    for (const found of findAll(child, tagName)) out.push(found);
  }
  return out;
}

function textContent(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textContent).join("");
}

test("the icons are Phosphor's bold Check and X, as @phosphor-icons/react/ssr renders them", () => {
  for (const [kind, Icon] of [
    ["check", Check],
    ["x", X],
  ] as const) {
    const markup = renderToStaticMarkup(createElement(Icon, { weight: "bold" }));
    assert.match(markup, /viewBox="0 0 256 256"/);
    assert.equal(markup.match(/ d="([^"]+)"/)?.[1], ICON_PATHS[kind], `${kind} path`);
    const tree = run([element("p", [text(kind === "check" ? "✅" : "❌")])]);
    const svg = findAll(tree, "svg")[0];
    assert.equal(svg?.properties?.viewBox, "0 0 256 256");
    assert.equal(svg?.properties?.fill, "currentColor");
    assert.equal(findAll(tree, "path")[0]?.properties?.d, ICON_PATHS[kind]);
  }
});

test("a table cell's check emoji becomes an icon with a Yes label", () => {
  const tree = run([element("table", [element("tr", [element("td", [text("✅")])])])]);
  const svgs = findAll(tree, "svg");
  assert.equal(svgs.length, 1);
  assert.equal((svgs[0]?.properties?.className as string[] | undefined)?.[0], "docs-emoji-check");
  assert.equal(svgs[0]?.properties?.["aria-hidden"], "true");
  const spans = findAll(tree, "span");
  assert.equal(spans.length, 1);
  assert.equal(textContent(spans[0] as HastNode), "Yes");
});

test("a table cell's x emoji becomes an icon with a No label", () => {
  const tree = run([element("table", [element("tr", [element("th", [text("❌")])])])]);
  const svgs = findAll(tree, "svg");
  assert.equal((svgs[0]?.properties?.className as string[] | undefined)?.[0], "docs-emoji-x");
  const spans = findAll(tree, "span");
  assert.equal(textContent(spans[0] as HastNode), "No");
});

test("prose outside a table gets equivalent labels", () => {
  const tree = run([element("p", [text("✅ Verify Installation: do the thing")])]);
  const spans = findAll(tree, "span");
  assert.equal(textContent(spans[0] as HastNode), "Check mark");

  const treeX = run([element("p", [text("❌ do not do the thing")])]);
  const spansX = findAll(treeX, "span");
  assert.equal(textContent(spansX[0] as HastNode), "Cross mark");
});

test("surrounding text and spacing survive the split", () => {
  const tree = run([element("p", [text("before ✅ after")])]);
  const paragraph = tree.children?.[0] as HastNode;
  const values = (paragraph.children ?? []).filter((n) => n.type === "text").map((n) => n.value);
  assert.deepEqual(values, ["before ", " after"]);
});

test("inline code is left untouched", () => {
  const tree = run([element("p", [element("code", [text("✅")])])]);
  assert.equal(findAll(tree, "svg").length, 0);
  const code = findAll(tree, "code")[0] as HastNode;
  assert.equal(textContent(code), "✅");
});

test("a fenced code block is left untouched", () => {
  const tree = run([element("pre", [element("code", [text("- [x] ✅ done\n- [ ] ❌ not done")])])]);
  assert.equal(findAll(tree, "svg").length, 0);
});

test("a trailing variation selector is stripped", () => {
  const tree = run([element("p", [text("✔️ done")])]);
  const spans = findAll(tree, "span");
  assert.equal(textContent(spans[0] as HastNode), "Check mark");
  const paragraph = tree.children?.[0] as HastNode;
  const trailingText = (paragraph.children ?? [])
    .filter((n) => n.type === "text")
    .map((n) => n.value);
  assert.deepEqual(trailingText, [" done"]);
});

test("a bare check mark without variation selector is recognized", () => {
  const tree = run([element("p", [text("✔ done")])]);
  assert.equal(
    (findAll(tree, "svg")[0]?.properties?.className as string[] | undefined)?.[0],
    "docs-emoji-check",
  );
});

test("a trailing variation selector is stripped from the cross mark emoji", () => {
  const tree = run([element("p", [text("❌️ x")])]);
  const spans = findAll(tree, "span");
  assert.equal(textContent(spans[0] as HastNode), "Cross mark");
  const paragraph = tree.children?.[0] as HastNode;
  const trailingText = (paragraph.children ?? [])
    .filter((n) => n.type === "text")
    .map((n) => n.value);
  assert.deepEqual(trailingText, [" x"]);
});

test("a heavy multiplication x is treated as an x mark", () => {
  const tree = run([element("p", [text("✖️ not supported")])]);
  assert.equal(
    (findAll(tree, "svg")[0]?.properties?.className as string[] | undefined)?.[0],
    "docs-emoji-x",
  );
});

test("several emoji in one text node all convert", () => {
  const tree = run([element("td", [text("✅ this, ❌ that, and ✅ another")])]);
  const svgs = findAll(tree, "svg");
  assert.equal(svgs.length, 3);
  assert.deepEqual(
    svgs.map((s) => (s.properties?.className as string[] | undefined)?.[0]),
    ["docs-emoji-check", "docs-emoji-x", "docs-emoji-check"],
  );
  const spans = findAll(tree, "span");
  assert.deepEqual(
    spans.map((s) => textContent(s)),
    ["Yes", "No", "Yes"],
  );
});

test("kbd content is left untouched", () => {
  const tree = run([element("kbd", [text("✅")])]);
  assert.equal(findAll(tree, "svg").length, 0);
});

test("script content is left untouched", () => {
  const tree = run([element("script", [text("✅")])]);
  assert.equal(findAll(tree, "svg").length, 0);
});

test("a text node of a quarter million emoji becomes icons without overflowing the stack", () => {
  const count = 250_000;
  const tree = run([element("p", [text("✅".repeat(count))])]);
  assert.equal(findAll(tree, "svg").length, count);
});

test("emoji between prose keep their order in a long text node", () => {
  const tree = run([element("p", [text("a✅b❌c")])]);
  const p = tree.children?.[0] as HastNode;
  assert.deepEqual(
    (p.children ?? []).map((n) => (n.type === "text" ? n.value : n.tagName)),
    ["a", "svg", "span", "b", "svg", "span", "c"],
  );
});
