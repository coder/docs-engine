import assert from "node:assert/strict";
import test from "node:test";
import { createProcessor } from "@mdx-js/mdx";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { coderMdxOptions } from "./mdx-config.js";

// End-to-end pins for the interactions no unit test can see: compile real .md
// through the exact plugin chain `fumadocs-mdx` builds from `coderMdxOptions`
// (the same `applyMdxPreset` expansion its processor uses) and assert on the
// compiled output. These exist because the sanitizer sits mid-pipeline, and its
// failure mode is silent stripping of whatever another plugin produced.

async function compileMd(md: string): Promise<string> {
  const resolved = await applyMdxPreset(coderMdxOptions)("bundler");
  const processor = createProcessor({ ...resolved, format: "md" });
  return String(await processor.process({ value: md, path: "e2e.md" }));
}

test("e2e: raw <script> in a doc never reaches the compiled output", async () => {
  const out = await compileMd("hello\n\n<script>alert(1)</script>\n");
  assert.doesNotMatch(out, /alert\(1\)/);
  assert.doesNotMatch(out, /"script"/);
});

test("e2e: heading ids stay bare so fragment links keep working", async () => {
  // fumadocs' remarkHeading assigns `id: "usage"` at the remark stage, and
  // every `#usage` href (in-page, cross-doc, externally shared) targets that
  // bare form. The sanitizer must not rewrite it.
  const out = await compileMd("## Usage\n\n[jump](#usage)\n");
  assert.match(out, /"usage"/);
  assert.doesNotMatch(out, /user-content-usage/);
});

test("e2e: GFM footnote ids keep their single prefix and match their hrefs", async () => {
  // remark-rehype already namespaces footnotes as user-content-fn-*; a second
  // prefix breaks the jump, the return arrow, and aria-describedby.
  const out = await compileMd("text[^1]\n\n[^1]: a note\n");
  assert.match(out, /user-content-fn-1/);
  assert.doesNotMatch(out, /user-content-user-content-/);
});

test("e2e: a callout inside a list item still renders as a Callout", async () => {
  const out = await compileMd("- item\n\n  > [!NOTE]\n  > inside a list\n");
  assert.match(out, /Callout/);
  assert.match(out, /inside a list/);
});

test("e2e: a tabs block inside raw wrapper HTML still renders as Tabs", async () => {
  const out = await compileMd(
    '<div align="center">\n\n<div class="tabs">\n\n## One\n\nbody one\n\n</div>\n\n</div>\n',
  );
  assert.match(out, /Tabs/);
  assert.match(out, /body one/);
});

test("e2e: a markdown table inside a tabs block keeps its cells", async () => {
  // Tab children pass through the sanitizer inside their placeholder; the
  // table must satisfy its own ancestor constraints there instead of being
  // dropped.
  const out = await compileMd('<div class="tabs">\n\n## UI\n\n| H |\n| - |\n| cellA |\n\n</div>\n');
  assert.match(out, /Tabs/);
  assert.match(out, /cellA/);
  assert.match(out, /"td"/);
});

test("e2e: a table row inside a Gate inside a table survives intact", async () => {
  // The Gate's tr/td have their table ancestor OUTSIDE the MDX node. If the
  // sanitizer detached the Gate's children into their own fragment, the row
  // would lose its ancestry, unwrap to bare text, and foster-parent outside
  // the table.
  const out = await compileMd(
    [
      "<table>",
      "<tbody>",
      "<tr><td>always</td></tr>",
      "",
      '<div data-cond="premium">',
      "",
      "<tr><td>premium row</td></tr>",
      "",
      "</div>",
      "",
      "</tbody>",
      "</table>",
      "",
    ].join("\n"),
  );
  assert.match(out, /Gate/);
  // The tr/td compile as elements that are the Gate's OWN children — not
  // unwrapped to a bare text child of the Gate, and not foster-parented out of
  // the Gate into the surrounding table.
  assert.match(
    out,
    /Gate, \{\s*cond: "premium",\s*children: _jsx\(_components\.tr, \{\s*children: _jsx\(_components\.td, \{\s*children: "premium row"/,
  );
  assert.doesNotMatch(out, /Gate, \{\s*cond: "premium",\s*children: "premium row"/);
});

test("e2e: fenced code keeps Shiki classes and inline token styles", async () => {
  // The config places the sanitizer before the default plugins precisely so
  // Shiki's inline styles are added after `style` stripping; a reorder would
  // silently unstyle every code block. Pin the consequence, not the order.
  const out = await compileMd("```ts\nconst x = 1;\n```\n");
  assert.match(out, /shiki/);
  assert.match(out, /style/);
});

test("e2e: conditional-content markers compile to Gate and Var elements", async () => {
  const out = await compileMd(
    [
      '<div data-cond="premium">',
      "",
      'Premium body with a var: <span data-var="access_url"></span>.',
      "",
      "> [!NOTE]",
      "> a callout inside the gate",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  assert.match(out, /Gate/);
  assert.match(out, /"premium"/);
  assert.match(out, /Var/);
  assert.match(out, /access_url/);
  // The callout plugin still transforms inside the gate.
  assert.match(out, /Callout/);
  // The rewritten output carries no raw marker attributes.
  assert.doesNotMatch(out, /data-cond/);
});

test("e2e: a gating marker the remark plugin does not rewrite keeps its attribute", async () => {
  // Only div markers are rewritten to Gate; any other marker must keep its
  // attribute so the theme's backstop rule ([data-cond]{display:none}) hides
  // the content instead of displaying it to every tier. (The backstop is a
  // visual mitigation — the bytes still ship; content removal is DOCS-829.)
  const out = await compileMd(
    '| plan |\n| - |\n| <span data-cond="premium">premium-only</span> |\n',
  );
  assert.match(out, /"data-cond": "premium"/);
});
