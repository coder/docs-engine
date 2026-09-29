import assert from "node:assert/strict";
import test from "node:test";
import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { TitleText } from "@coder/docs-ui";
import { createProcessor, run } from "@mdx-js/mdx";
import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as runtime from "react/jsx-runtime";
import { createDocsSearchRoute, toSearchText } from "./search.js";
import type { DocsPageData, DocsSource } from "./types.js";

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

// A real loader carrying one compiled page, with the `structuredData` field
// `fumadocs-mdx` adds to every page.
function sourceFor(structuredData: StructuredData): DocsSource {
  const files: VirtualFile<{
    pageData: DocsPageData & { structuredData: StructuredData };
    metaData: MetaData;
  }>[] = [
    {
      type: "page",
      path: "guide.md",
      data: { title: "Guide", body: () => createElement("p"), toc: [], structuredData },
    },
  ];
  return loader({ baseUrl: "/", source: { files } });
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

async function renderHeadingIds(md: string): Promise<string[]> {
  const resolved = await applyMdxPreset(coderMdxOptions)("bundler");
  const processor = createProcessor({ ...resolved, format: "md", outputFormat: "function-body" });
  const file = await processor.process({ value: md, path: "e2e.md" });
  const { default: Content } = await run(String(file), { ...runtime, baseUrl: import.meta.url });
  const html = renderToStaticMarkup(createElement(Content));
  const container = document.createElement("div");
  container.innerHTML = html;
  return [...container.querySelectorAll("h1, h2, h3, h4, h5, h6")].map(
    (heading) => heading.getAttribute("id") as string,
  );
}

type IndexedDoc = { type: string; url: string; content: string };

function indexedDocs(index: unknown): IndexedDoc[] {
  return Object.values((index as { docs: { docs: Record<string, IndexedDoc> } }).docs.docs);
}

test("e2e: a heading result links to the anchor the rendered page gives that heading", async () => {
  const md = [
    "# Guide",
    "",
    "Intro.",
    "",
    "## Access URL",
    "",
    "Where the server is reached.",
    "",
    "## The `--experiments` flag",
    "",
    "Turns experiments on.",
    "",
    "### Access URL",
    "",
    "A repeated heading text.",
    "",
  ].join("\n");
  const renderedIds = await renderHeadingIds(md);
  assert.deepEqual(renderedIds, ["guide", "access-url", "the---experiments-flag", "access-url-1"]);

  const docs = indexedDocs(await exportIndex(await compileToStructuredData(md)));
  const headingUrls = docs.filter((doc) => doc.type === "heading").map((doc) => doc.url);
  assert.deepEqual(
    headingUrls,
    renderedIds.map((id) => `/guide#${id}`),
  );
  const underRepeat = docs.find((doc) => doc.content === "A repeated heading text.");
  assert.equal(underRepeat?.url, "/guide#access-url-1");
});

// The security invariant: no indexed string may contain a RAW '<' — entities
// (`&lt;`) are allowed and inert, because the dialog's remark pass decodes a
// character reference into a text node and rehype-raw only reparses raw html
// nodes, so an escaped bracket can never open a tag.
test("e2e: no executable markup ever reaches the exported search index", async () => {
  const structuredData = await compileToStructuredData(
    '# Guide\n\nBefore <iframe srcdoc="<script>alert(1)</script>"> after.\n',
  );
  // The remark-stage structuredData still carries the raw HTML verbatim (the
  // sanitizer only runs in the rehype render pipeline) — this is exactly the
  // exposure the index build must close.
  assert.match(JSON.stringify(structuredData), /<iframe/);

  const index = await exportIndex(structuredData);
  for (const value of collectStrings(index)) {
    assert.ok(
      !value.includes("<"),
      `indexed string still contains a raw '<': ${JSON.stringify(value)}`,
    );
  }
});

test("e2e: prose placeholders survive as escaped, searchable text", async () => {
  const structuredData = await compileToStructuredData(
    "# Guide\n\nFirst set <your-token> in your env, then run `coder login <organization>`.\n",
  );
  const strings = collectStrings(await exportIndex(structuredData));
  // The invariant still holds: nothing raw...
  for (const value of strings) {
    assert.ok(
      !value.includes("<"),
      `indexed string still contains a raw '<': ${JSON.stringify(value)}`,
    );
  }
  // ...but the placeholders are preserved as escaped literal text, so they are
  // searchable and visible in result snippets instead of vanishing.
  assert.ok(
    strings.some((value) => value.includes("&lt;your-token&gt;")),
    "prose placeholder was stripped from the index instead of escaped",
  );
  assert.ok(
    strings.some((value) => value.includes("&lt;organization&gt;")),
    "inline-code placeholder was stripped from the index instead of escaped",
  );
  // Orama tokenized the placeholder words, so a query for them can match.
  assert.ok(
    strings.some((value) => value === "token" || value.includes("your-token")),
    "placeholder text was not tokenized into the index",
  );
});

test("e2e: element-named placeholders like <template> stay searchable", async () => {
  // `template`, `var` and `select` are HTML element names AND Coder
  // vocabulary. Markup is classified by shape, not by name, so these bare
  // placeholders must survive into the index as escaped text.
  const structuredData = await compileToStructuredData(
    "# Guide\n\nRun `coder create --template <template>`, then bind <var> and pick <select>.\n",
  );
  const strings = collectStrings(await exportIndex(structuredData));
  for (const value of strings) {
    assert.ok(
      !value.includes("<"),
      `indexed string still contains a raw '<': ${JSON.stringify(value)}`,
    );
  }
  for (const placeholder of ["&lt;template&gt;", "&lt;var&gt;", "&lt;select&gt;"]) {
    assert.ok(
      strings.some((value) => value.includes(placeholder)),
      `element-named placeholder ${placeholder} was stripped from the index instead of escaped`,
    );
  }
  // Orama tokenized "template", so a query for Coder's most important noun matches.
  assert.ok(
    strings.some((value) => value.includes("template")),
    "placeholder text was not tokenized into the index",
  );
});

test("the search index carries premium bodies, not callouts or experimental bodies", async () => {
  // Premium documentation is public: a `data-cond="premium"` body must be
  // searchable by everyone. Only the `PremiumCallout` label ("Requires a
  // Coder Premium license...") is excluded. An `Experimental` block, compiled
  // here through the runtime pipeline (`coderMdxOptions`, no static render
  // context), is a different story: whether a reader's deployment has the
  // flag on is unknowable at build time, so its body must not be searchable
  // by anyone until then.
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
      '<div data-feature="alpha">',
      "",
      "## Experimental heading",
      "",
      "The experimentbody text.",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  const strings = collectStrings(await exportIndex(structuredData));
  assert.ok(
    strings.some((value) => value.toLowerCase().includes("publicvisible")),
    "ungated content should still be indexed",
  );
  assert.ok(
    strings.some((value) => value.toLowerCase().includes("premium heading")),
    "a premium body's heading is public documentation and must be indexed",
  );
  assert.ok(
    strings.some((value) => value.toLowerCase().includes("premiumsecret")),
    "a premium body's text is public documentation and must be indexed",
  );
  assert.ok(
    !strings.some((value) => value.toLowerCase().includes("requires a coder premium license")),
    "the PremiumCallout label leaked into the search index",
  );
  assert.ok(
    !strings.some((value) => value.toLowerCase().includes("experimental heading")),
    "an experimental body's heading leaked into the search index before any deployment resolved the flag",
  );
  assert.ok(
    !strings.some((value) => value.toLowerCase().includes("experimentbody")),
    "an experimental body's text leaked into the search index before any deployment resolved the flag",
  );
});

test("e2e: the exported index carries no sort data", async () => {
  // Fumadocs' search ranks by relevance and never sorts, so Orama's sort
  // index (content/page_id/type/url, duplicated per document) should never
  // be exported: `sorting.sorts` and `sortableProperties` must be absent,
  // leaving only the disabled marker.
  const structuredData = await compileToStructuredData(
    "# Guide\n\nSome body text about experiments and prometheus.\n",
  );
  const index = (await exportIndex(structuredData)) as { sorting?: unknown };
  assert.deepEqual(index.sorting, { enabled: false });
});

test("toSearchText strips real tags, split and attribute-embedded ones included", () => {
  // Split openers: the tag-shaped `<scr<b>` has no HTML name, so it is escaped
  // rather than stripped — either way nothing raw survives.
  const split = toSearchText("a <scr<b>ipt>alert(1)</script> b");
  assert.ok(!split.includes("<"), `raw '<' survived: ${split}`);
  assert.equal(split, "a &lt;scr&lt;b&gt;ipt&gt;alert(1) b");
  // A tag hidden inside another tag's attribute is consumed with its host.
  assert.equal(toSearchText('<iframe srcdoc="<script>alert(1)</script>">x'), 'alert(1) "&gt;x');
  // Plain prose passes through untouched.
  assert.equal(toSearchText("plain **text** stays"), "plain **text** stays");
});

test("toSearchText escapes non-tag angle-bracket text instead of deleting it", () => {
  // Prose placeholders keep their text, entity-escaped so the dialog renders
  // them literally and they can never parse as markup.
  assert.equal(
    toSearchText("set <your-token> and <user>@<host>"),
    "set &lt;your-token&gt; and &lt;user&gt;@&lt;host&gt;",
  );
  // `&` is escaped first, so escaping cannot compound.
  assert.equal(toSearchText("Tom & Jerry"), "Tom &amp; Jerry");
});

test("toSearchText classifies markup by shape, not by element name", () => {
  // Element-named placeholders — Coder's own vocabulary — are prose: a bare
  // `<word>` carries no closing slash, no attributes, and is not a close tag,
  // so it is escaped and stays searchable. Under the old WHATWG name-list
  // predicate every one of these vanished from the index.
  assert.equal(
    toSearchText("coder create --template <template>"),
    "coder create --template &lt;template&gt;",
  );
  assert.equal(
    toSearchText("declare <var> and <select>"),
    "declare &lt;var&gt; and &lt;select&gt;",
  );
  assert.equal(
    toSearchText("pipe <output> into <data> at <time>"),
    "pipe &lt;output&gt; into &lt;data&gt; at &lt;time&gt;",
  );
  // Real markup shapes are still stripped, whatever the name: a close tag...
  assert.equal(toSearchText("a</template>b"), "a b");
  // ...a self-closing tag...
  assert.equal(toSearchText("line<br/>break"), "line break");
  assert.equal(toSearchText("<custom-thing/>x"), "x");
  // ...and an open tag carrying attributes.
  assert.equal(toSearchText("an <img src=x> here"), "an here");
  assert.equal(toSearchText('<iframe srcdoc="payload">x'), "x");
  // Comments, doctypes and processing instructions are markup too.
  assert.equal(toSearchText("a <!-- hidden --> b <!DOCTYPE html> c <?php ?> d"), "a b c d");
  // A bare `<script>` opener is prose-shaped: escaped to inert text, never a
  // raw bracket. The close tag that would make it execute is stripped.
  assert.equal(toSearchText("<script>alert(1)</script>"), "&lt;script&gt;alert(1)");
});

test("toSearchText decodes entities exactly once and re-strips what they form", () => {
  // Encoded markup decodes to tag-shaped text: the close tag is markup by
  // shape and is stripped, while the bare `<script>` opener is prose-shaped
  // and is re-escaped to inert text.
  assert.equal(toSearchText("&lt;script&gt;alert(1)&lt;/script&gt;"), "&lt;script&gt;alert(1)");
  // Numeric references behave the same.
  assert.equal(toSearchText("&#60;script&#62;&#x61;"), "&lt;script&gt;a");
  // Double-encoding cannot smuggle a bracket through the single decode pass:
  // the lone decode yields `&lt;script&gt;`, whose `&` is re-escaped.
  const doubled = toSearchText("&amp;lt;script&amp;gt;");
  assert.ok(!doubled.includes("<"), `raw '<' survived: ${doubled}`);
  assert.equal(doubled, "&amp;lt;script&amp;gt;");
  // NUL and lone-surrogate references are junk, not smuggled characters.
  assert.equal(toSearchText("&#0;x&#xD800;y"), "x y");
});

test("e2e: the exported index does not depend on the order the loader returns pages in", async () => {
  const structuredData = await compileToStructuredData("# Guide\n\nSome text.\n");
  const page = (url: string) => ({
    path: `${url}.md`,
    url,
    locale: undefined,
    data: { title: url, structuredData },
  });
  const indexOf = async (urls: string[]) => {
    const source = {
      getPages: () => urls.map(page),
      getPageTree: () => ({ name: "", children: [] }),
    } as unknown as DocsSource;
    return await (await createDocsSearchRoute(source).GET()).text();
  };
  assert.equal(await indexOf(["/b", "/a", "/c"]), await indexOf(["/a", "/b", "/c"]));
});

test("e2e: a code title's wrapping backticks are stripped from the exported index", async () => {
  const structuredData = await compileToStructuredData("# Guide\n\nSome text.\n");
  const source = {
    getPages: () => [
      {
        path: "disable.md",
        url: "/disable",
        locale: undefined,
        data: { title: "`coder oauth2-provider dcr disable`", structuredData },
      },
    ],
    getPageTree: () => ({ name: "", children: [] }),
  } as unknown as DocsSource;
  const response = await createDocsSearchRoute(source).GET();
  const index = await response.json();
  const strings = collectStrings(index);
  assert.ok(strings.includes("coder oauth2-provider dcr disable"));
  assert.ok(!strings.some((s) => s.includes("`")), "the exported index carries no raw backtick");
});

test("e2e: a code-title folder's breadcrumb keeps its command text, not its backticks", async () => {
  const structuredData = await compileToStructuredData("# Guide\n\nSome text.\n");
  // A real nested tree, as `navTitlePlugin` leaves it: the folder's `name` is
  // a `<TitleText>` element, not a string, since its meta title is a code
  // title (`isCodeTitle`).
  const source = {
    getPages: () => [
      {
        path: "disable.md",
        url: "/oauth2-provider/disable",
        locale: undefined,
        data: { title: "`coder oauth2-provider dcr disable`", structuredData },
      },
    ],
    getPageTree: () => ({
      name: "Docs",
      children: [
        {
          type: "folder",
          name: createElement(TitleText, { title: "`oauth2-provider`" }),
          children: [
            {
              type: "page",
              name: createElement(TitleText, { title: "`coder oauth2-provider dcr disable`" }),
              url: "/oauth2-provider/disable",
            },
          ],
        },
      ],
    }),
  } as unknown as DocsSource;
  const response = await createDocsSearchRoute(source).GET();
  const index = (await response.json()) as {
    docs: { docs: Record<string, { url: string; breadcrumbs?: string[] }> };
  };
  const doc = Object.values(index.docs.docs).find((d) => d.url === "/oauth2-provider/disable");
  assert.ok(
    doc?.breadcrumbs?.includes("oauth2-provider"),
    `the code-title folder is missing from the breadcrumbs: ${JSON.stringify(doc?.breadcrumbs)}`,
  );
});
