import assert from "node:assert/strict";
import test from "node:test";
import { createProcessor } from "@mdx-js/mdx";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { coderMdxOptions } from "./mdx-config";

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

// The compiled module exports the data Fumadocs feeds to the search index.
// Isolating it keeps a search assertion from accidentally matching the page
// body, where the same text legitimately appears.
function structuredData(out: string): string {
  const match = /structuredData\s*=\s*(\{[\s\S]*?\});/.exec(out);
  assert.ok(match, "compiled output exports structuredData");
  return match[1] as string;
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
  // The sanitizer sanitizes Tab children as their own fragment; the table must
  // satisfy its own ancestor constraints there instead of being dropped.
  const out = await compileMd('<div class="tabs">\n\n## UI\n\n| H |\n| - |\n| cellA |\n\n</div>\n');
  assert.match(out, /Tabs/);
  assert.match(out, /cellA/);
  assert.match(out, /"td"/);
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

test("e2e: gated content is left out of the search index", async () => {
  // The index is built once and served to every deployment, so anything the
  // structure pass extracts is readable by anyone. Gated text must not be in
  // it, while the surrounding public text still is.
  const out = await compileMd(
    [
      "Public intro.",
      "",
      '<div data-cond="premium">',
      "",
      "## Premium heading",
      "",
      "Premium body text.",
      "",
      "</div>",
      "",
      "Public outro.",
      "",
    ].join("\n"),
  );
  const indexed = structuredData(out);
  assert.match(indexed, /Public intro\./);
  assert.match(indexed, /Public outro\./);
  assert.doesNotMatch(indexed, /Premium body text\./);
  assert.doesNotMatch(indexed, /Premium heading/);
  // The gated text still renders for entitled readers, so it stays in the body.
  assert.match(out, /Premium body text\./);
});
