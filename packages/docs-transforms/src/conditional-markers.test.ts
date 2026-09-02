import assert from "node:assert/strict";
import { test } from "node:test";

import { findConditionalMarkerDefects } from "./conditional-markers.js";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";
import type { MdastNode } from "./mdx-plugins/mdast.js";

const reasons = (content: string): string[] =>
  findConditionalMarkerDefects(content).map((d) => d.reason);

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

test("an unknown license tier is reported with the accepted tiers", () => {
  const defects = findConditionalMarkerDefects('<div data-cond="enterprise">\n\nx\n\n</div>\n');
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /unknown license tier "enterprise"/);
  assert.match(defects[0]?.reason ?? "", /oss \| premium/);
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

test("a var span with content between its tags is reported", () => {
  const defects = findConditionalMarkerDefects('Your URL: <span data-var="access_url">-</span>.\n');
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /must be empty/);
});

test("markers in code fences and inline code are examples, not defects", () => {
  const fenced = [
    "Authors write:",
    "",
    "```md",
    '<div data-cond="enterprise">',
    "unterminated on purpose",
    "```",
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

// The validator exists to catch what the rewrite silently drops, so the two
// must agree on the grammar. This pins that agreement: everything the validator
// accepts is actually rewritten into a component.
test("every marker form the validator accepts is rewritten by the plugin", () => {
  const html = (value: string): MdastNode => ({ type: "html", value });
  const para = (children: MdastNode[]): MdastNode => ({ type: "paragraph", children });

  const tree: MdastNode = {
    type: "root",
    children: [
      html('<div data-cond="premium">'),
      para([{ type: "text", value: "Body." }]),
      html("</div>"),
      html('<div data-feature="workspace-proxies">'),
      para([{ type: "text", value: "At " }, html('<span data-var="access_url">'), html("</span>")]),
      html("</div>"),
      para([html('<span data-var="access_url"/>')]),
    ],
  };
  remarkConditionalContent()(tree);

  const rendered = JSON.stringify(tree);
  assert.doesNotMatch(rendered, /data-cond/);
  assert.doesNotMatch(rendered, /data-feature/);
  assert.doesNotMatch(rendered, /data-var/);
  assert.equal(
    (tree.children ?? []).filter((n) => (n as MdastNode).name === "Gate").length,
    2,
    "both gates rewritten",
  );
});
