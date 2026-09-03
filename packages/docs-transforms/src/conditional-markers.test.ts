import assert from "node:assert/strict";
import { test } from "node:test";
import { fromMarkdown } from "mdast-util-from-markdown";

import { findConditionalMarkerDefects, findFeatureFlags } from "./conditional-markers.js";
import type { MdastNode } from "./mdx-plugins/mdast.js";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";

const reasons = (content: string): string[] =>
  findConditionalMarkerDefects(content).map((d) => d.reason);

// Parse the way the validator does and run the rewrite, so a test can compare
// what the validator says with what the plugin actually did to the same tree.
function rewrite(md: string): MdastNode {
  const tree = fromMarkdown(md) as unknown as MdastNode;
  remarkConditionalContent()(tree);
  return tree;
}

// A marker attribute that survived the rewrite: the theme hides it (gates) or
// leaves it inert (vars) for every reader.
const MARKER_LEFT = /data-(cond|feature|var)=/;

function countNamed(node: MdastNode, name: string): number {
  const own = node.name === name ? 1 : 0;
  return own + (node.children ?? []).reduce((n, child) => n + countNamed(child, name), 0);
}

test("well-formed markers are not defects", () => {
  assert.deepEqual(
    findConditionalMarkerDefects(
      [
        '<div data-cond="premium">',
        "",
        "Premium body.",
        "",
        "</div>",
        "",
        '<div data-feature="workspace-proxies">',
        "",
        'Flagged body, at <span data-var="access_url"></span>.',
        "",
        "</div>",
        "",
        'Self-closing form: <span data-var="access_url"/>.',
        "",
      ].join("\n"),
    ),
    [],
  );
});

test("a gate that never closes is reported", () => {
  const defects = findConditionalMarkerDefects('<div data-cond="premium">\n\nBody.\n');
  assert.equal(defects.length, 1);
  assert.equal(defects[0]?.line, 1);
  assert.match(defects[0]?.reason ?? "", /never closed/);
});

test("a data-cond value other than premium is reported", () => {
  const defects = findConditionalMarkerDefects('<div data-cond="enterprise">\n\nx\n\n</div>\n');
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /data-cond accepts only "premium"/);
});

test('data-cond="oss" is reported as a defect', () => {
  // `oss` was a real gate value under the old fail-closed Gate; under the
  // annotation contract a block that applies to every deployment needs no
  // marker at all, so `data-cond` accepts only `premium`.
  const src = '<div data-cond="oss">\n\nx\n\n</div>\n';
  const defects = findConditionalMarkerDefects(src);
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /data-cond accepts only "premium"/);
  // And the rewrite really does leave it un-rewritten, exactly like an
  // unclosed gate.
  const tree = rewrite(src);
  assert.equal(countNamed(tree, "Premium"), 0);
  assert.match(JSON.stringify(tree), MARKER_LEFT);
});

test("marker spellings the rewrite does not accept are reported, not ignored", () => {
  // Each of these renders as plain HTML on GitHub and would be silently hidden
  // by the theme's fail-closed rule instead of gated.
  assert.match(reasons("<div data-cond='premium'>\n\nx\n\n</div>\n")[0] ?? "", /exactly as/);
  assert.match(
    reasons('<div class="note" data-cond="premium">\n\nx\n\n</div>\n')[0] ?? "",
    /no other attributes/,
  );
  assert.match(
    reasons('<section data-feature="beta">\n\nx\n\n</section>\n')[0] ?? "",
    /exactly as/,
  );
  assert.match(reasons('<span data-var="access_url" class="x"></span>\n')[0] ?? "", /exactly as/);
});

test("a tag with two marker attributes is one defect naming the ambiguity", () => {
  // A tag with both cond and feature attributes matches neither marker
  // pattern (only one attribute is allowed), so the rewrite does not match
  // the tag at all. One defect for one tag, with the reason the author
  // needs — not two "no other attributes" reports.
  const defects = findConditionalMarkerDefects(
    '<div data-cond="premium" data-feature="workspace-proxies">\n\nx\n\n</div>\n',
  );
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /one marker attribute, not data-cond and data-feature/);
});

test("a var span with content between its tags is reported", () => {
  const defects = findConditionalMarkerDefects('Your URL: <span data-var="access_url">-</span>.\n');
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /must be empty/);
});

test("markers in code fences, indented code, and inline code are examples, not defects", () => {
  const fenced = [
    "Authors write:",
    "",
    "```md",
    '<div data-cond="enterprise">',
    "unterminated on purpose",
    "```",
    "",
    "Or, indented:",
    "",
    '    <div data-cond="enterprise">',
    "    still an example",
    "",
    'Inline: `<div data-cond="nope">`.',
    "",
  ].join("\n");
  assert.deepEqual(findConditionalMarkerDefects(fenced), []);
});

test("defect lines point at the source line the author edits", () => {
  const defects = findConditionalMarkerDefects(
    ["# Title", "", "Intro.", "", '<div data-cond="enterprise">', "", "x", "", "</div>", ""].join(
      "\n",
    ),
  );
  assert.equal(defects[0]?.line, 5);
  assert.equal(defects[0]?.marker, '<div data-cond="enterprise">');
});

test("a defect inside a multi-line HTML block is attributed to the tag's own line", () => {
  // The block starts at line 3; the malformed gate tag is its second line.
  const defects = findConditionalMarkerDefects(
    ["# Title", "", "<div>", '<div data-cond="enterprise">', "x", "</div>", "</div>", ""].join(
      "\n",
    ),
  );
  assert.equal(defects.length, 1);
  assert.equal(defects[0]?.line, 4);
});

// Review blocker (PR #57, finding 2): the validator used to scan flat text to
// EOF while the rewrite walks html SIBLINGS in one mdast list. Both directions
// of that mismatch come out of ordinary authoring, and the validator must
// agree with the rewrite on each.
test("a closer indented into a list item does not close the gate, and is reported", () => {
  // The `</div>` parses as a child of the list item, not a root-level sibling,
  // so the rewrite never sees it: the marker stays and the theme hides the
  // block from every reader. A flat text scan found the `</div>` and reported
  // nothing — the exact silent hole this module exists to close.
  const src = ['<div data-cond="premium">', "", "- Step one", "", "  </div>", ""].join("\n");
  const defects = findConditionalMarkerDefects(src);
  assert.equal(defects.length, 1);
  assert.equal(defects[0]?.line, 1);
  assert.match(defects[0]?.reason ?? "", /never closed/);
  // And the rewrite really does leave it: no Premium, marker attribute intact.
  const tree = rewrite(src);
  assert.equal(countNamed(tree, "Premium"), 0);
  assert.match(JSON.stringify(tree), MARKER_LEFT);
});

test("an inline <div> inside a gated paragraph is not a second opener (no false positive)", () => {
  // The stray `<div class="x">` is inline html inside a paragraph, invisible to
  // the rewrite's sibling walk, which closes the gate at the real `</div>`. A
  // flat text scan counted it as +1 and demanded a second close, hard-failing a
  // strict sync on a page the pipeline handles.
  const src = [
    '<div data-cond="premium">',
    "",
    'Text with a stray <div class="x"> inside.',
    "",
    "</div>",
    "",
  ].join("\n");
  assert.deepEqual(findConditionalMarkerDefects(src), []);
  const tree = rewrite(src);
  assert.equal(countNamed(tree, "Premium"), 1);
  assert.doesNotMatch(JSON.stringify(tree), /data-cond=/);
});

test("a gate opener glued to preceding markup is not rewritten, and is reported", () => {
  // No blank line between the table and the opener, so remark hands both to
  // the rewrite as ONE html node whose value starts with `<table`, and the
  // opener pattern (anchored at the node start) never matches.
  const src = [
    "<table><tr><td>x</td></tr></table>",
    '<div data-cond="premium">',
    "",
    "Body.",
    "",
    "</div>",
    "",
  ].join("\n");
  const defects = findConditionalMarkerDefects(src);
  assert.equal(defects.length, 1);
  assert.equal(defects[0]?.line, 2);
  assert.match(defects[0]?.reason ?? "", /begin its own HTML block/);
  const tree = rewrite(src);
  assert.equal(countNamed(tree, "Premium"), 0);
  assert.match(JSON.stringify(tree), /data-cond=/);
});

test("a var span inside a raw HTML block is not injected, and is reported", () => {
  // Without blank lines the whole gate is one html node; the span inside it is
  // never an inline html node of its own, so the rewrite leaves it as written.
  const src = [
    '<div data-cond="premium">',
    'At <span data-var="access_url"></span>.',
    "</div>",
    "",
  ].join("\n");
  const defects = findConditionalMarkerDefects(src);
  assert.equal(defects.length, 1);
  assert.equal(defects[0]?.line, 2);
  assert.match(defects[0]?.reason ?? "", /inline in Markdown prose/);
  const tree = rewrite(src);
  assert.equal(countNamed(tree, "Premium"), 1, "the gate itself is fine");
  assert.equal(countNamed(tree, "Var"), 0);
  assert.match(JSON.stringify(tree), /data-var=/);
});

test("a gate inside a list item is judged against the list item's children", () => {
  // The rewrite recurses into child lists first, so a gate that opens and
  // closes inside one list item is rewritten there; the validator must look in
  // the same place rather than at the root.
  const src = ["- Item", "", '  <div data-cond="premium">', "", "  Body.", "", "  </div>", ""].join(
    "\n",
  );
  assert.deepEqual(findConditionalMarkerDefects(src), []);
  assert.equal(countNamed(rewrite(src), "Premium"), 1);
});

// Review blocker (PR #57, finding 3): a prose mention of `data-cond=` was a
// fatal build failure, attributed to whatever `<` happened to precede it.
test("prose that mentions the marker syntax is not a defect", () => {
  // Plain prose, no markup anywhere.
  assert.deepEqual(findConditionalMarkerDefects("Set data-cond= to the tier you need.\n"), []);
  // Unrelated markup upstream and inline: the old scan bound the attribute to
  // the nearest `<`, thousands of characters away or in another element.
  assert.deepEqual(
    findConditionalMarkerDefects(
      [
        "# Gating",
        "",
        '<img src="x.png" alt="a">',
        "",
        "Set data-cond= to the tier. Use <kbd>Ctrl</kbd> and data-feature= here, then <kbd>Enter</kbd>.",
        "",
      ].join("\n"),
    ),
    [],
  );
  // Prose absorbed into an HTML block (no blank line after the opener) is
  // still prose: the attribute is outside any tag the tokenizer recognizes.
  assert.deepEqual(
    findConditionalMarkerDefects(
      '<div data-cond="premium">\nSet data-cond= to the tier.\n</div>\n',
    ),
    [],
  );
});

// The validator exists to catch what the rewrite silently drops, so the two
// must agree in both directions on the same source. One fixture drives both:
// every accepted form is fully rewritten, and every rejected form is one the
// rewrite really leaves alone.
test("validator and rewrite agree: accepted forms are rewritten, rejected forms are not", () => {
  const accepted = [
    '<div data-cond="premium">\n\nBody.\n\n</div>\n',
    '<div data-feature="workspace-proxies">\n\nBody.\n\n</div>\n',
    'At <span data-var="access_url"></span>.\n',
    'At <span data-var="access_url"/>.\n',
    // Content sharing the opener node (no blank lines) still closes in-node.
    '<div data-cond="premium">\n<table><tr><td>x</td></tr></table>\n</div>\n',
    // Nested gates.
    '<div data-cond="premium">\n\n<div data-feature="x">\n\nInner.\n\n</div>\n\n</div>\n',
    // A `</div>` inside a comment or a quoted attribute value is not a close
    // for either side (shared tokenizer).
    '<div data-cond="premium">\n\n<!-- </div> -->\n\nBody.\n\n</div>\n',
    '<div data-cond="premium">\n\n<img alt="</div>" src="x.png">\n\nBody.\n\n</div>\n',
  ];
  for (const src of accepted) {
    assert.deepEqual(findConditionalMarkerDefects(src), [], `accepted: ${JSON.stringify(src)}`);
    const tree = rewrite(src);
    assert.doesNotMatch(JSON.stringify(tree), MARKER_LEFT, `rewritten: ${JSON.stringify(src)}`);
    assert.ok(
      countNamed(tree, "Premium") + countNamed(tree, "Experimental") + countNamed(tree, "Var") > 0,
      `produced a component: ${JSON.stringify(src)}`,
    );
  }

  const rejected = [
    "<div data-cond='premium'>\n\nx\n\n</div>\n",
    '<div class="note" data-cond="premium">\n\nx\n\n</div>\n',
    '<section data-feature="beta">\n\nx\n\n</section>\n',
    '<span data-var="access_url" class="x"></span>\n',
    'Your URL: <span data-var="access_url">-</span>.\n',
    '<div data-cond="premium" data-feature="x">\n\nx\n\n</div>\n',
    '<div data-cond="premium">\n\nBody.\n',
    '<div data-cond="premium">\n\n- Step one\n\n  </div>\n',
    '<table><tr><td>x</td></tr></table>\n<div data-cond="premium">\n\nBody.\n\n</div>\n',
    '<div data-cond="premium">\nAt <span data-var="access_url"></span>.\n</div>\n',
    // `data-cond` accepts only `premium`: any other value (the historical
    // `oss` included) is well-formed HTML but not a marker the rewrite
    // matches at all.
    '<div data-cond="oss">\n\nx\n\n</div>\n',
    '<div data-cond="enterprise">\n\nx\n\n</div>\n',
  ];
  for (const src of rejected) {
    assert.ok(findConditionalMarkerDefects(src).length > 0, `rejected: ${JSON.stringify(src)}`);
    assert.match(
      JSON.stringify(rewrite(src)),
      MARKER_LEFT,
      `left un-rewritten by the plugin: ${JSON.stringify(src)}`,
    );
  }

  // `data-cond` accepts only `premium`: any other value is well-formed HTML
  // but the rewrite declines to treat it as a marker at all — no Premium is
  // produced, exactly like an unclosed gate.
  for (const nonPremiumCond of [
    '<div data-cond="oss">\n\nx\n\n</div>\n',
    '<div data-cond="enterprise">\n\nx\n\n</div>\n',
  ]) {
    assert.equal(countNamed(rewrite(nonPremiumCond), "Premium"), 0, nonPremiumCond);
  }
});

test("findFeatureFlags lists each data-feature opener with its line, once per flag per line", () => {
  const md =
    '# T\n\n<div data-feature="alpha">\n\nA\n\n</div>\n\n<div data-feature="beta">\n\nB\n\n</div>\n\n`<div data-feature="in-code">`\n';
  assert.deepEqual(findFeatureFlags(md), [
    { flag: "alpha", line: 3 },
    { flag: "beta", line: 9 },
  ]);
});

test("findFeatureFlags deduplicates two openers for the same flag on the same line", () => {
  // Both tags are glued onto one line with no blank line between them, so
  // remark hands them to the rewrite as one html node; even once the
  // position rule below drops the second (it does not begin the node), the
  // dedup must still hold for any other way a flag/line pair could repeat.
  const md = '<div data-feature="a"><div data-feature="a">\n\nx\n\n</div>\n\n</div>\n';
  assert.deepEqual(findFeatureFlags(md), [{ flag: "a", line: 1 }]);
});

test("findFeatureFlags does not count an opener glued to preceding markup in the same node", () => {
  // No blank line before the <div>, so remark hands the table and the opener
  // to the rewrite as ONE html node whose value starts with "<table"; the
  // opener pattern (anchored at the node start) never matches, and the
  // rewrite leaves the tag as inert HTML. It must not be counted as one of
  // the page's flags either.
  const md = '<p>hi</p>\n<div data-feature="ghost">\n\nx\n\n</div>\n';
  assert.deepEqual(findFeatureFlags(md), []);
});
