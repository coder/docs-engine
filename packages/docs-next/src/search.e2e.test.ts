import assert from "node:assert/strict";
import test from "node:test";
import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { createProcessor } from "@mdx-js/mdx";
import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { createDocsSearchRoute, toSearchText } from "./search.js";
import type { DocsSource } from "./types.js";

// End-to-end pins for the search index: compile real .md through the exact
// plugin chain `fumadocs-mdx` builds from `coderMdxOptions` (the same
// `applyMdxPreset` expansion its processor uses), then feed the resulting
// `structuredData` through `createDocsSearchRoute` and inspect the exported
// Orama index — the file the client-side search dialog fetches and re-renders.

async function compileToStructuredData(md: string): Promise<StructuredData> {
  const resolved = await applyMdxPreset(coderMdxOptions)("bundler");
  const processor = createProcessor({ ...resolved, format: "md" });
  const file = await processor.process({ value: md, path: "e2e.md" });
  const data = (file.data as { structuredData?: StructuredData }).structuredData;
  assert.ok(data, "expected the pipeline to emit structuredData");
  return data;
}

// A minimal loader output carrying one compiled page: just the members
// `createFromSource` touches when building the static index.
function sourceFor(structuredData: StructuredData): DocsSource {
  return {
    getPages: () => [
      {
        path: "guide.md",
        url: "/guide",
        locale: undefined,
        data: { title: "Guide", structuredData },
      },
    ],
    getPageTree: () => ({ name: "", children: [] }),
  } as unknown as DocsSource;
}

async function exportIndex(structuredData: StructuredData): Promise<unknown> {
  const route = createDocsSearchRoute(sourceFor(structuredData));
  const response = await route.GET();
  return await response.json();
}

// Every string anywhere in the exported index dump, including Orama's
// internal token structures — all of them derive from indexed content.
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

test("e2e: raw corpus HTML never reaches the exported search index", async () => {
  const structuredData = await compileToStructuredData(
    '# Guide\n\nBefore <iframe srcdoc="<script>alert(1)</script>"> after.\n',
  );
  // The remark-stage structuredData still carries the raw HTML verbatim (the
  // sanitizer only runs in the rehype render pipeline) — this is exactly the
  // exposure the index build must close.
  assert.match(JSON.stringify(structuredData), /<iframe/);

  const index = await exportIndex(structuredData);
  for (const value of collectStrings(index)) {
    assert.ok(!value.includes("<"), `indexed string still contains '<': ${JSON.stringify(value)}`);
  }
});

test("e2e: gated content is searchable by nobody while public content stays indexed", async () => {
  const structuredData = await compileToStructuredData(
    [
      "# Guide",
      "",
      "A publicvisible paragraph.",
      "",
      '<div data-cond="premium">',
      "",
      "## Premium heading",
      "",
      "The premiumsecret body.",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  const strings = collectStrings(await exportIndex(structuredData));
  assert.ok(
    !strings.some((value) => value.toLowerCase().includes("premiumsecret")),
    "gated body text leaked into the search index",
  );
  assert.ok(
    !strings.some((value) => value.toLowerCase().includes("premium heading")),
    "gated heading leaked into the search index",
  );
  assert.ok(
    strings.some((value) => value.toLowerCase().includes("publicvisible")),
    "ungated content should still be indexed",
  );
});

test("toSearchText strips tags, including split and attribute-embedded ones", () => {
  assert.ok(!toSearchText("a <scr<b>ipt>alert(1)</script> b").includes("<"));
  assert.ok(!toSearchText('<iframe srcdoc="<script>alert(1)</script>">x').includes("<"));
  // Plain prose passes through untouched.
  assert.equal(toSearchText("plain **text** stays"), "plain **text** stays");
});

test("toSearchText decodes entities exactly once and re-strips what they form", () => {
  // Encoded markup decodes to tags, which are then stripped.
  assert.equal(toSearchText("&lt;script&gt;alert(1)&lt;/script&gt;"), "alert(1)");
  // Numeric references behave the same.
  assert.equal(toSearchText("&#60;script&#62;&#x61;"), "a");
  // Double-encoding cannot smuggle a bracket through the single decode pass.
  assert.ok(!toSearchText("&amp;lt;script&amp;gt;").includes("<"));
});
