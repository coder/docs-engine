import assert from "node:assert/strict";
import { test } from "node:test";

import type { MdastNode } from "./mdast.js";
import { remarkDetailsAccordion, stripTags } from "./remark-details-accordion.js";

test("stripTags removes inline tags and collapses whitespace", () => {
  assert.equal(stripTags("<b>Hi</b>   there"), "Hi there");
  assert.equal(stripTags("Show <code>config.yaml</code>"), "Show config.yaml");
  assert.equal(stripTags("  spaced  "), "spaced");
  assert.equal(stripTags(""), "");
});

test("stripTags keeps a bare less-than sign and the text after it", () => {
  assert.equal(stripTags("a < b <code>x</code>"), "a < b x");
});

test("stripTags repeats until no tag remains, so nested fragments cannot reassemble one", () => {
  assert.equal(stripTags("<scr<script>ipt>alert(1)</scr</script>ipt>"), "alert(1)");
  assert.equal(stripTags("<script>alert(1)</script>"), "alert(1)");
});

test("stripTags stays linear on a run of unclosed tags", () => {
  const start = performance.now();
  stripTags("<".repeat(50_000));
  assert.ok(performance.now() - start < 500);
});

// Nested tags used to remove one level per pass (quadratic); the scan removes
// them in one pass, so growth from k to 4k stays close to 4x, not the ~16x a
// quadratic implementation would show, and even a large k finishes quickly.
test("stripTags stays linear on nested tags", () => {
  const nested = (k: number) => `${"<".repeat(k)}a${">b".repeat(k)}`;
  const time = (k: number) => {
    const start = performance.now();
    stripTags(nested(k));
    return performance.now() - start;
  };
  const k = 50_000;
  const small = time(k);
  const large = time(4 * k);
  assert.ok(large < 500, `expected 4k to finish well under 500ms, took ${large}ms`);
  assert.ok(
    large < small * 8 + 50,
    `expected roughly linear growth (4x), got ${small}ms -> ${large}ms`,
  );
});

test("stripTags decodes character references after stripping tags", () => {
  // Decoded after stripping, so `&lt;code&gt;` yields the literal text (as
  // GitHub renders it) instead of shipping the entity into the title verbatim.
  assert.equal(stripTags("Use &lt;code&gt; here"), "Use <code> here");
  assert.equal(stripTags("A &amp; B"), "A & B");
  assert.equal(stripTags("<b>&quot;quoted&quot;</b>"), '"quoted"');
});

const html = (value: string): MdastNode => ({ type: "html", value });
const para = (value: string): MdastNode => ({
  type: "paragraph",
  children: [{ type: "text", value }],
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
const listOf = (children: MdastNode[]): MdastNode => ({
  type: "list",
  children: [{ type: "listItem", children }],
});

function run(children: MdastNode[]): MdastNode {
  const tree: MdastNode = { type: "root", children };
  remarkDetailsAccordion()(tree);
  return tree;
}

test("an inline <details><summary> becomes a single-item Accordions", () => {
  const tree = run([
    html("<details><summary>Advanced</summary>"),
    para("body"),
    html("</details>"),
  ]);
  assert.equal(kids(tree).length, 1);
  const accordions = at(tree);
  assert.equal(accordions.type, "mdxJsxFlowElement");
  assert.equal(accordions.name, "Accordions");
  assert.deepEqual(
    attrs(accordions).map((a) => [a.name, a.value]),
    [["type", "single"]],
  );
  const accordion = at(accordions);
  assert.equal(accordion.name, "Accordion");
  assert.deepEqual(
    attrs(accordion).map((a) => [a.name, a.value]),
    [["title", "Advanced"]],
  );
  assert.deepEqual(kids(accordion), [para("body")]);
});

test("a separate <summary> node is used as the title", () => {
  const tree = run([
    html("<details>"),
    html("<summary>More info</summary>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "More info");
  assert.deepEqual(kids(accordion), [para("body")]);
});

test("inline tags in the summary are stripped from the title", () => {
  const tree = run([
    html("<details><summary>Show <code>config.yaml</code></summary>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "Show config.yaml");
});

test("character references in the summary decode to literal text in the title", () => {
  const tree = run([
    html("<details><summary>Use &lt;code&gt; blocks</summary>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "Use <code> blocks");
});

test("an unclosed <details> block is left untouched", () => {
  const tree = run([html("<details><summary>X</summary>"), para("body")]);
  assert.equal(kids(tree).length, 2);
  assert.equal(at(tree).type, "html");
});

test("a </details><br> close is left as native disclosure (not converted)", () => {
  const tree = run([html("<details><summary>X</summary>"), para("body"), html("</details><br>")]);
  assert.equal(kids(tree).length, 3);
  assert.equal(at(tree).type, "html");
  assert.equal(at(tree, 1).type, "paragraph");
  assert.equal(at(tree, 2).type, "html");
});

test("a <details> inside a list item converts when delimiters are clean", () => {
  const tree = run([
    listOf([html("<details><summary>Nested</summary>"), para("body"), html("</details>")]),
  ]);
  const list = at(tree);
  assert.equal(list.type, "list");
  const item = at(list);
  assert.equal(item.type, "listItem");
  assert.equal(kids(item).length, 1);
  const accordions = at(item);
  assert.equal(accordions.type, "mdxJsxFlowElement");
  assert.equal(accordions.name, "Accordions");
  const accordion = at(accordions);
  assert.equal(accordion.name, "Accordion");
  assert.deepEqual(
    attrs(accordion).map((a) => [a.name, a.value]),
    [["title", "Nested"]],
  );
  assert.deepEqual(kids(accordion), [para("body")]);
});

test("a nested <details> falls back to native disclosure (outer not converted)", () => {
  const tree = run([
    html("<details><summary>Outer</summary>"),
    html("<details><summary>Inner</summary>"),
    para("inner body"),
    html("</details>"),
    para("outer body"),
    html("</details>"),
  ]);
  assert.equal(at(tree).type, "html");
  // Inner has a clean close so it converts independently.
  const innerAccordions = at(tree, 1);
  assert.equal(innerAccordions.type, "mdxJsxFlowElement");
  assert.equal(innerAccordions.name, "Accordions");
  assert.equal(at(tree, 2).type, "paragraph");
  assert.equal(at(tree, 3).type, "html");
  assert.equal(kids(tree).length, 4);
});

test("content sharing the closing </details> node is preserved, not dropped", () => {
  // No blank line before </details>, so remark groups the table and the close
  // tag into one html node. The table must survive inside the accordion.
  const tree = run([
    html("<details><summary>T</summary>"),
    para("text para"),
    html("<table><tr><td>keep me</td></tr></table>\n</details>"),
  ]);
  assert.equal(kids(tree).length, 1);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "T");
  const raw = kids(accordion).find((n) => n.type === "html");
  assert.ok(raw, "the table sharing the </details> node must survive");
  assert.match(raw.value as string, /keep me/);
  assert.doesNotMatch(raw.value as string, /<\/details>/);
});

test("content after </summary> in the opening node is preserved", () => {
  const tree = run([
    html("<details><summary>T</summary>\n<p>intro</p>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "T");
  const first = at(accordion);
  assert.equal(first.type, "html");
  assert.match(first.value as string, /intro/);
  assert.ok(kids(accordion).some((n) => n.type === "paragraph"));
});

test("content after </summary> in a separate summary node is preserved", () => {
  const tree = run([
    html("<details>"),
    html("<summary>T</summary>\n<p>intro</p>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "T");
  const first = at(accordion);
  assert.equal(first.type, "html");
  assert.match(first.value as string, /intro/);
  assert.ok(kids(accordion).some((n) => n.type === "paragraph"));
});

test("a block held entirely in the opening node converts without swallowing siblings", () => {
  // The opener carries its own </details>, so the stray close below belongs to
  // nothing and must not be treated as this block's delimiter.
  const tree = run([
    html("<details><summary>T</summary><p>body</p></details>"),
    para("outside"),
    html("</details>"),
  ]);
  assert.equal(kids(tree).length, 3);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "T");
  const raw = at(accordion);
  assert.match(raw.value as string, /body/);
  assert.doesNotMatch(raw.value as string, /<\/details>/);
  assert.equal(at(tree, 1).type, "paragraph");
  assert.equal(at(tree, 2).type, "html");
});

test("trailing markup after a self-contained </details> falls back to native disclosure", () => {
  const tree = run([html("<details><summary>T</summary><p>body</p></details><br>")]);
  assert.equal(kids(tree).length, 1);
  assert.equal(at(tree).type, "html");
});

test("an accordion holding a very large number of blocks does not overflow the stack", () => {
  const body = Array.from({ length: 250_000 }, () => para("x"));
  const tree = run([html("<details><summary>Many</summary>"), ...body, html("</details>")]);
  assert.equal(kids(at(at(tree))).length, body.length);
});

test("a summary opener with no close finishes quickly on a long html node", () => {
  for (const open of [
    `<details>${"<summary></summary ".repeat(30_000)}`,
    `<details>${"<summary>x ".repeat(60_000)}`,
    `<details><summary ${"a ".repeat(60_000)}`,
  ]) {
    const start = performance.now();
    const tree = run([html(open), para("body"), html("</details>")]);
    assert.ok(performance.now() - start < 1500);
    assert.equal(kids(tree).length, 3, "left as native HTML");
  }
});

test("summary matching is case-insensitive and takes the first summary that closes", () => {
  const tree = run([
    html("<details><SUMMARY class='x'>First</SUMMARY> <summary>Second</summary>"),
    para("body"),
    html("</details>"),
  ]);
  const accordion = at(at(tree));
  assert.equal(attrAt(accordion).value, "First");
  assert.deepEqual(kids(accordion), [
    { type: "html", value: " <summary>Second</summary>" },
    para("body"),
  ]);
});

test("a tag that only starts with summary is not a summary", () => {
  const tree = run([
    html("<details><summaryx>a</summaryx></summary>"),
    para("b"),
    html("</details>"),
  ]);
  assert.equal(kids(tree).length, 3);
});
