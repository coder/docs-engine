import assert from "node:assert/strict";
import { test } from "node:test";

import type { MdastNode } from "./mdast.js";
import { remarkSafeHeadingIds } from "./remark-safe-heading-ids.js";

const heading = (id: unknown, children: MdastNode[] = []): MdastNode => ({
  type: "heading",
  depth: 2,
  data: { hProperties: { id } },
  children,
});

function idsAfter(...headings: MdastNode[]): unknown[] {
  const tree: MdastNode = { type: "root", children: headings };
  remarkSafeHeadingIds()(tree);
  return headings.map((h) => (h.data as { hProperties: { id: unknown } }).hProperties.id);
}

test("a heading id that names a Next.js bootstrap global gets the user-content prefix", () => {
  assert.deepEqual(idsAfter(heading("__next_f"), heading("__next_s"), heading("__next-data")), [
    "user-content-__next_f",
    "user-content-__next_s",
    "user-content-__next-data",
  ]);
});

test("every other heading id is left as it is", () => {
  assert.deepEqual(
    idsAfter(
      heading("usage"),
      heading("__host-prefix-cookies"),
      heading("a__next"),
      heading("_x"),
      heading("créer"),
    ),
    ["usage", "__host-prefix-cookies", "a__next", "_x", "créer"],
  );
});

test("a heading nested in a blockquote or list item is covered, and a heading without an id is skipped", () => {
  const nested = heading("__next_f");
  const bare: MdastNode = { type: "heading", depth: 2, children: [] };
  const tree: MdastNode = {
    type: "root",
    children: [
      { type: "blockquote", children: [nested] },
      { type: "list", children: [{ type: "listItem", children: [bare] }] },
    ],
  };
  remarkSafeHeadingIds()(tree);
  assert.equal(
    (nested.data as { hProperties: { id: string } }).hProperties.id,
    "user-content-__next_f",
  );
  assert.equal(bare.data, undefined);
});
