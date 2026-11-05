import assert from "node:assert/strict";
import { test } from "node:test";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { MdastNode } from "./mdast.js";
import { remarkLikeC4View } from "./remark-likec4-view.js";

function run(markdown: string): MdastNode {
  const tree = fromMarkdown(markdown) as unknown as MdastNode;
  remarkLikeC4View()(tree);
  return tree;
}

test("rewrites a closed marker into LikeC4View and keeps the fallback", () => {
  const tree = run('<div data-likec4-view="deployment">\n\n![Diagram](/images/a.png)\n\n</div>\n');
  const [node] = tree.children ?? [];
  assert.equal(node?.type, "mdxJsxFlowElement");
  assert.equal((node as { name?: string }).name, "LikeC4View");
  assert.deepEqual((node as { attributes?: unknown[] }).attributes, [
    { type: "mdxJsxAttribute", name: "viewId", value: "deployment" },
  ]);
  assert.equal(node?.children?.[0]?.type, "paragraph");
});

test("leaves an unclosed marker alone", () => {
  const tree = run('<div data-likec4-view="deployment">\n\nText\n');
  assert.equal(tree.children?.[0]?.type, "html");
});

test("rejects a view id that is not a plain token", () => {
  const tree = run('<div data-likec4-view="x\\" onclick="y">\n\nText\n\n</div>\n');
  assert.equal(tree.children?.[0]?.type, "html");
});
