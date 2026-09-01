import assert from "node:assert/strict";
import { test } from "node:test";

import { remarkGithubCallouts } from "./remark-github-callouts.js";
import type { MdastNode } from "./mdast.js";

const text = (value: string): MdastNode => ({ type: "text", value });
const para = (children: MdastNode[]): MdastNode => ({
  type: "paragraph",
  children,
});
const quote = (children: MdastNode[]): MdastNode => ({
  type: "blockquote",
  children,
});
const kids = (n: MdastNode | undefined): MdastNode[] => (n?.children ?? []) as MdastNode[];
const attrs = (n: MdastNode | undefined): MdastNode[] => (n?.attributes as MdastNode[]) ?? [];
// Index a node's children (or attributes) and assert the entry exists, so the
// tests read one node under noUncheckedIndexedAccess without a cast per access.
const at = (n: MdastNode | undefined, i = 0): MdastNode => {
  const child = kids(n)[i];
  assert(child);
  return child;
};
const attrAt = (n: MdastNode | undefined, i = 0): MdastNode => {
  const attr = attrs(n)[i];
  assert(attr);
  return attr;
};

function run(children: MdastNode[]): MdastNode {
  const tree: MdastNode = { type: "root", children };
  remarkGithubCallouts()(tree);
  return tree;
}

test("a [!NOTE] blockquote becomes a Callout with the marker stripped", () => {
  const tree = run([quote([para([text("[!NOTE] Body text.")])])]);
  const callout = at(tree);
  assert.equal(callout.type, "mdxJsxFlowElement");
  assert.equal(callout.name, "Callout");
  assert.deepEqual(
    attrs(callout).map((a) => [a.name, a.value]),
    [
      ["type", "info"],
      ["title", "Note"],
    ],
  );
  assert.equal(at(at(callout)).value, "Body text.");
});

test("each GitHub alert maps to its Callout type and title", () => {
  const cases: Array<[string, string, string]> = [
    ["NOTE", "info", "Note"],
    ["TIP", "success", "Tip"],
    ["IMPORTANT", "idea", "Important"],
    ["WARNING", "warn", "Warning"],
    ["CAUTION", "error", "Caution"],
  ];
  for (const [marker, type, title] of cases) {
    const tree = run([quote([para([text(`[!${marker}] x`)])])]);
    const callout = at(tree);
    assert.equal(callout.name, "Callout");
    assert.deepEqual(
      attrs(callout).map((a) => a.value),
      [type, title],
    );
  }
});

test("a plain blockquote is left untouched", () => {
  const tree = run([quote([para([text("Just a quote.")])])]);
  assert.equal(at(tree).type, "blockquote");
});

test("a marker on its own line drops the trailing break", () => {
  const tree = run([quote([para([text("[!WARNING]"), { type: "break" }, text("Body")])])]);
  const callout = at(tree);
  assert.equal(callout.name, "Callout");
  const bodyPara = at(callout);
  assert.deepEqual(kids(bodyPara), [text("Body")]);
});

test("nested alerts inside a callout body are converted", () => {
  const tree = run([quote([para([text("[!NOTE] Outer")]), quote([para([text("[!TIP] Inner")])])])]);
  const outer = at(tree);
  assert.equal(outer.name, "Callout");
  const nested = at(outer, 1);
  assert.equal(nested.name, "Callout");
  assert.equal(attrAt(nested).value, "success");
});
