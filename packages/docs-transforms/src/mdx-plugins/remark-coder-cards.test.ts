import assert from "node:assert/strict";
import { test } from "node:test";

import type { MdastNode } from "./mdast.js";
import { remarkCoderCards } from "./remark-coder-cards.js";

const html = (value: string): MdastNode => ({ type: "html", value });
const text = (value: string): MdastNode => ({ type: "text", value });
const code = (value: string): MdastNode => ({ type: "inlineCode", value });
const strong = (...children: MdastNode[]): MdastNode => ({ type: "strong", children });
const link = (url: string, ...children: MdastNode[]): MdastNode => ({
  type: "link",
  url,
  children,
});
const paragraph = (...children: MdastNode[]): MdastNode => ({ type: "paragraph", children });
const item = (...inline: MdastNode[]): MdastNode => ({
  type: "listItem",
  spread: false,
  checked: null,
  children: [paragraph(...inline)],
});
const list = (ordered: boolean, ...items: MdastNode[]): MdastNode => ({
  type: "list",
  ordered,
  spread: false,
  children: items,
});

const OPEN = html('<div class="cards">');
const CLOSE = html("</div>");

// Index a node's children or attributes and assert the entry exists, so the
// tests read one node under noUncheckedIndexedAccess without a cast per access.
const kids = (n: MdastNode | undefined): MdastNode[] => (n?.children ?? []) as MdastNode[];
const at = (n: MdastNode | undefined, i = 0): MdastNode => {
  const child = kids(n)[i];
  assert(child);
  return child;
};
const attrs = (n: MdastNode | undefined): MdastNode[] => (n?.attributes as MdastNode[]) ?? [];
const attr = (n: MdastNode | undefined, name: string): unknown =>
  attrs(n).find((a) => a.name === name)?.value;

function run(children: MdastNode[]): MdastNode {
  const tree: MdastNode = { type: "root", children };
  remarkCoderCards()(tree);
  return tree;
}

// Plain text of an inline tree, the reader's view of a description.
function plain(nodes: MdastNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
      return node.children ? plain(node.children) : "";
    })
    .join("");
}

test("a cards block becomes Cards with one Card per list item", () => {
  const tree = run([
    OPEN,
    list(
      false,
      item(
        link("/install/server/requirements", text("Requirements")),
        text(": Check the host before you install."),
      ),
      item(link("https://coder.com/docs", text("Docs"))),
    ),
    CLOSE,
  ]);

  assert.equal(kids(tree).length, 1);
  const cards = at(tree);
  assert.equal(cards.type, "mdxJsxFlowElement");
  assert.equal(cards.name, "Cards");
  assert.deepEqual(attrs(cards), []);
  assert.deepEqual(
    kids(cards).map((card) => card.name),
    ["Card", "Card"],
  );

  const [first, second] = kids(cards);
  assert.equal(first?.type, "mdxJsxFlowElement");
  assert.equal(attr(first, "title"), "Requirements");
  assert.equal(attr(first, "href"), "/install/server/requirements");
  assert.equal(plain(kids(at(first))), "Check the host before you install.");

  assert.equal(attr(second, "title"), "Docs");
  assert.equal(attr(second, "href"), "https://coder.com/docs");
  assert.deepEqual(kids(second), []);
});

test("a description keeps inline code, emphasis, and strong", () => {
  const tree = run([
    OPEN,
    list(
      false,
      item(
        link("/install/server/requirements", text("Requirements")),
        text(": Run "),
        code("coder version"),
        text(" and "),
        { type: "emphasis", children: [text("check")] },
        text(" the "),
        strong(text("output")),
        text("."),
      ),
    ),
    CLOSE,
  ]);
  const description = at(at(at(tree)));
  assert.equal(description.type, "paragraph");
  assert.deepEqual(
    kids(description).map((node) => node.type),
    ["text", "inlineCode", "text", "emphasis", "text", "strong", "text"],
  );
});

test("a fragment href is accepted", () => {
  const tree = run([
    OPEN,
    list(false, item(link("#troubleshooting", text("Troubleshooting")))),
    CLOSE,
  ]);
  assert.equal(attr(at(at(tree)), "href"), "#troubleshooting");
});

test("a link inside a description unwraps to its text", () => {
  const tree = run([
    OPEN,
    list(
      false,
      item(
        link("/install", text("Install")),
        text(": See "),
        link("/admin/users", text("the user guide")),
        text(" first."),
      ),
    ),
    CLOSE,
  ]);
  const description = at(at(at(tree)));
  assert.equal(description.type, "paragraph");
  assert.equal(
    kids(description).some((node) => node.type === "link"),
    false,
  );
  assert.equal(plain(kids(description)), "See the user guide first.");
});

test("a colon-less description bails, leaving the block untouched", () => {
  const input = [
    OPEN,
    list(false, item(link("/install", text("Install")), text(" is the first step."))),
    CLOSE,
  ];
  const expected = structuredClone(input);
  assert.deepEqual(run(input).children, expected);
});

test("a description holding inline html bails, leaving the block untouched", () => {
  const input = [
    OPEN,
    list(false, item(link("/install", text("Install")), text(": a "), html("<b>x</b>"))),
    CLOSE,
  ];
  const expected = structuredClone(input);
  assert.deepEqual(run(input).children, expected);
});

const failClosed: [string, MdastNode[]][] = [
  ["an ordered list", [OPEN, list(true, item(link("/install", text("Install")))), CLOSE]],
  [
    "an item that does not start with a link",
    [OPEN, list(false, item(text("See "), link("/install", text("Install")))), CLOSE],
  ],
  [
    "an item that holds two paragraphs",
    [
      OPEN,
      list(false, {
        type: "listItem",
        spread: true,
        checked: null,
        children: [paragraph(link("/install", text("Install"))), paragraph(text("More"))],
      }),
      CLOSE,
    ],
  ],
  [
    "an item with a nested list",
    [
      OPEN,
      list(false, {
        type: "listItem",
        spread: false,
        checked: null,
        children: [paragraph(link("/install", text("Install"))), list(false, item(text("nested")))],
      }),
      CLOSE,
    ],
  ],
  [
    "a task item",
    [OPEN, list(false, { ...item(link("/install", text("Install"))), checked: true }), CLOSE],
  ],
  [
    "a link with no title text",
    [OPEN, list(false, item(link("/install", { type: "image", url: "/x.png", alt: "" }))), CLOSE],
  ],
  [
    "a link reference instead of a link",
    [
      OPEN,
      list(false, item({ type: "linkReference", identifier: "a", children: [text("Install")] })),
      CLOSE,
    ],
  ],
  [
    "a link title holding inline html",
    [OPEN, list(false, item(link("/install", text("Install "), html("<b>x</b>")))), CLOSE],
  ],
  ["a javascript href", [OPEN, list(false, item(link("javascript:alert(1)", text("Run")))), CLOSE]],
  [
    "a mixed-case javascript href",
    [OPEN, list(false, item(link("JaVaScRiPt:alert(1)", text("Run")))), CLOSE],
  ],
  [
    "a tab-split javascript href",
    [OPEN, list(false, item(link("java\tscript:alert(1)", text("Run")))), CLOSE],
  ],
  [
    "a data href",
    [OPEN, list(false, item(link("data:text/html,<script>x</script>", text("Run")))), CLOSE],
  ],
  ["a mailto href", [OPEN, list(false, item(link("mailto:docs@coder.com", text("Mail")))), CLOSE]],
  [
    "a protocol-relative href",
    [OPEN, list(false, item(link("//evil.example/x", text("Run")))), CLOSE],
  ],
  [
    "a backslash-relative href",
    [OPEN, list(false, item(link("/\\evil.example/x", text("Run")))), CLOSE],
  ],
  [
    "an opener that carries other markup",
    [
      html('<div class="cards"><span>'),
      list(false, item(link("/install", text("Install")))),
      CLOSE,
    ],
  ],
  [
    "a closer with content before it",
    [OPEN, list(false, item(link("/install", text("Install")))), html("<p>x</p></div>")],
  ],
  ["a block with no list", [OPEN, paragraph(link("/install", text("Install"))), CLOSE]],
];

for (const [name, input] of failClosed) {
  test(`fails closed on ${name}`, () => {
    const expected = structuredClone(input);
    assert.deepEqual(run(input).children, expected);
  });
}

test("a div that is not a cards block is untouched", () => {
  const input = [
    html('<div class="note">'),
    list(false, item(link("/install", text("Install")))),
    CLOSE,
  ];
  const expected = structuredClone(input);
  assert.deepEqual(run(input).children, expected);
});

test("a cards block with CRLF line endings converts", () => {
  const tree = run([
    html('<div class="cards">\r\n'),
    list(false, item(link("/install", text("Install")), text(": Start here."))),
    html("</div>\r\n"),
  ]);
  const cards = at(tree);
  assert.equal(cards.name, "Cards");
  assert.equal(attr(at(cards), "title"), "Install");
});

test("content after the closing div is kept as raw html", () => {
  const tree = run([
    OPEN,
    list(false, item(link("/install", text("Install")))),
    html("</div><p>after</p>"),
  ]);
  assert.equal(kids(tree).length, 2);
  assert.equal(at(tree).name, "Cards");
  assert.deepEqual(kids(tree)[1], { type: "html", value: "<p>after</p>" });
});

test("sibling content around a cards block is left in place", () => {
  const before = paragraph(text("Before"));
  const after = paragraph(text("After"));
  const tree = run([
    before,
    OPEN,
    list(false, item(link("/install", text("Install")))),
    CLOSE,
    after,
  ]);
  assert.deepEqual(
    kids(tree).map((node) => node.type),
    ["paragraph", "mdxJsxFlowElement", "paragraph"],
  );
  assert.equal(kids(tree)[0], before);
  assert.equal(kids(tree)[2], after);
});
