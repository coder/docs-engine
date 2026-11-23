import assert from "node:assert/strict";
import test from "node:test";
import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import type { ReleaseSchedule, StaticDocsRenderContext } from "@coder/docs-config";
import { createProcessor, run } from "@mdx-js/mdx";
import { applyMdxPreset } from "fumadocs-mdx/config";
import type { DefaultMDXOptions } from "fumadocs-mdx/config";
import { findConditionalMarkerDefects } from "./conditional-markers.js";
import { rewriteLegacyReleaseCalendar } from "./legacy-release-calendar.js";
import { coderMdxOptions, createCoderMdxOptions } from "./mdx-config.js";
import { rewriteContent, stripHtmlComments } from "./transform.js";

// End-to-end pins for the interactions no unit test can see: compile real .md
// through the exact plugin chain `fumadocs-mdx` builds from `coderMdxOptions`
// (the same `applyMdxPreset` expansion its processor uses) and assert on the
// compiled output. These exist because the sanitizer sits mid-pipeline, and its
// failure mode is silent stripping of whatever another plugin produced.

interface CompileOptions {
  options?: DefaultMDXOptions;
  frontmatter?: Record<string, unknown>;
}

async function compileMdFile(
  md: string,
  { options = coderMdxOptions, frontmatter = {} }: CompileOptions = {},
) {
  const resolved = await applyMdxPreset(options)("bundler");
  const processor = createProcessor({ ...resolved, format: "md" });
  return await processor.process({ value: md, path: "e2e.md", data: { frontmatter } });
}

async function compileMd(md: string): Promise<string> {
  return String(await compileMdFile(md));
}

// One node of the tree `renderMd` returns: the JSX type (a string — intrinsic
// tag name or stubbed component name) plus the evaluated props, children
// included. Structural assertions (what ended up INSIDE a Premium or Tab) need
// this; the compiled-source string can't express containment.
type Rendered = { type: unknown; props: Record<string, unknown> };

const jsx = (type: unknown, props: Record<string, unknown>): Rendered => ({ type, props });

// Compile through the same chain as `compileMd`, then evaluate the compiled
// module with a plain-object jsx runtime and name-string component stubs, so
// tests can walk the element tree the page would render.
async function renderMd(
  md: string,
  { options = coderMdxOptions, frontmatter = {} }: CompileOptions = {},
): Promise<Rendered> {
  const resolved = await applyMdxPreset(options)("bundler");
  const processor = createProcessor({ ...resolved, format: "md", outputFormat: "function-body" });
  const code = String(
    await processor.process({ value: md, path: "e2e.md", data: { frontmatter } }),
  );
  const mod = await run(code, { Fragment: "Fragment", jsx, jsxs: jsx, baseUrl: import.meta.url });
  const components = Object.fromEntries(
    [
      "Var",
      "Tabs",
      "Tab",
      "OSTab",
      "CodeBlockTabs",
      "CodeBlockTabsList",
      "CodeBlockTabsTrigger",
      "CodeBlockTab",
      "Callout",
      "Accordions",
      "Accordion",
      "Cards",
      "Card",
      "Premium",
      "PremiumCallout",
      "PremiumNote",
      "Experimental",
      "ExperimentalNote",
      "ReleasesTable",
    ].map((name) => [name, name]),
  );
  return (mod as { default: (props: unknown) => Rendered }).default({ components });
}

function isRendered(node: unknown): node is Rendered {
  return typeof node === "object" && node !== null && "type" in node && "props" in node;
}

// Every node in the rendered tree with the given type, depth-first.
function findAll(node: unknown, type: string): Rendered[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
  if (!isRendered(node)) return [];
  const rest = findAll(node.props.children, type);
  return node.type === type ? [node, ...rest] : rest;
}

// All text under a node. `skipType` prunes matching subtrees, so text OUTSIDE
// every Premium is `collectText(tree, "Premium")`.
function collectText(node: unknown, skipType?: string): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map((child) => collectText(child, skipType)).join("");
  if (!isRendered(node) || node.type === skipType) return "";
  return collectText(node.props.children, skipType);
}

test("e2e: fence meta cannot create a storage-backed tab group", async () => {
  // Fumadocs' fence tab syntax would persist the author's `tab-group` value
  // verbatim as a localStorage/sessionStorage key on the serving origin.
  const md = [
    '```bash tab="sr-only" tab-group="theme"',
    "echo one",
    "```",
    "",
    '```bash tab="hidden" tab-group="theme"',
    "echo two",
    "```",
    "",
  ].join("\n");
  const rendered = await renderMd(md);
  assert.equal(findAll(rendered, "CodeBlockTabs").length, 0);
  assert.equal(findAll(rendered, "CodeBlockTab").length, 0);
  assert.equal(findAll(rendered, "pre").length, 2);
  assert.match(collectText(rendered), /echo one/);
  assert.match(collectText(rendered), /echo two/);
});

test("e2e: the corpus cannot author an MDX expression, component, or ESM statement", async () => {
  // The sanitizer's passthrough allowlist is only safe because the corpus
  // compiles as `.md`: expression and JSX node types reaching the sanitizer
  // can then only have come from the engine's own remark plugins. This pins
  // the `format: "md"` half of that (the reparse half is pinned in
  // rehype-sanitize-coder-docs.test.ts) by feeding the compiler the three
  // constructs that would each produce a passthrough node in `.mdx`.
  //
  // If any of them were evaluated, `run()` below would throw a ReferenceError
  // on `alert` rather than returning a tree — so reaching the assertions at
  // all is part of what this test proves.
  const tree = await renderMd(
    [
      "export const toc = [{ depth: 1, title: 'injected' }]",
      "",
      "inline {alert(1)} expression",
      "",
      "{alert(2)}",
      "",
      '<Callout type="info" onClick="alert(3)">framed</Callout>',
      "",
    ].join("\n"),
  );

  const rendered = collectText(tree);
  // Braces survive as literal text: they were never an expression.
  assert.match(rendered, /\{alert\(1\)\}/);
  assert.match(rendered, /\{alert\(2\)\}/);
  assert.match(rendered, /export const toc/);

  // The component-shaped raw HTML did not become a real Callout, so nothing
  // carried its attacker attribute into a component's props.
  assert.deepEqual(findAll(tree, "Callout"), []);
  assert.match(rendered, /framed/);
  assert.doesNotMatch(JSON.stringify(tree), /onClick/i);
});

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

test("e2e: a raw HTML id is clobber-prefixed and its in-page link is rewritten to match", async () => {
  // The DOM-clobbering fix: an untrusted `<div id="location">` gets prefixed
  // (it could otherwise shadow `window.location`), and the existing
  // `[jump](#location)` anchor is rewritten alongside it so the link keeps
  // working in the static export.
  const out = await compileMd('<div id="location">\n\ntarget\n\n</div>\n\n[jump](#location)\n');
  assert.match(out, /"user-content-location"/);
  assert.match(out, /"#user-content-location"/);
  assert.doesNotMatch(out, /"#location"/);
});

test("e2e: a link to an id absent from the document is left untouched", async () => {
  const out = await compileMd("[nowhere](#does-not-exist)\n");
  assert.match(out, /"#does-not-exist"/);
  assert.doesNotMatch(out, /user-content-does-not-exist/);
});

// --- Fragment-rewrite hijack (PR #74 review, Critical 1) ------------------
// A colliding raw id/name must never redirect a link that already resolves
// to a trusted (heading/footnote) target: the rewrite only fires for a
// fragment that would otherwise dangle.

test("e2e: a raw id colliding with a heading id does not hijack the heading's link", async () => {
  const out = await compileMd('## Usage\n\n[jump](#usage)\n\n<div id="usage">evil</div>\n');
  // The heading keeps its bare id and the link still targets it.
  assert.match(out, /"usage"/);
  assert.match(out, /"#usage"/);
  // The colliding raw div gets its own (further) prefix, but nothing points
  // a link at it.
  assert.match(out, /"user-content-usage"/);
  assert.doesNotMatch(out, /"#user-content-usage"/);
});

test("e2e: a raw id colliding with a footnote's own id does not hijack the footnote jump", async () => {
  const out = await compileMd(
    'text[^1]\n\n[^1]: a note\n\n<div id="user-content-fn-1">evil</div>\n',
  );
  // The footnote reference still jumps at the real footnote.
  assert.match(out, /"#user-content-fn-1"/);
  // The colliding raw div is further-prefixed to a distinct id that nothing
  // links to.
  assert.match(out, /"user-content-user-content-fn-1"/);
  assert.doesNotMatch(out, /"#user-content-user-content-fn-1"/);
});

test("e2e: a raw id colliding with a footnote's backref id does not hijack the return arrow", async () => {
  const out = await compileMd(
    'text[^1]\n\n[^1]: a note\n\n<div id="user-content-fnref-1">evil</div>\n',
  );
  // The footnote's "back to reference" arrow still targets the real ref.
  assert.match(out, /"#user-content-fnref-1"/);
  assert.match(out, /"user-content-user-content-fnref-1"/);
  assert.doesNotMatch(out, /"#user-content-user-content-fnref-1"/);
});

// --- Manufactured id collisions (PR #74 review, round 2) ------------------
// Clobber-prefixing is a fixed transform (`bare -> user-content-bare`), so a
// raw id/name can land EXACTLY on a value fumadocs itself already assigned —
// not merely a bare fragment that happens to match (round 1's fix), but a
// literal duplicate `id` in the rendered document. Left alone, which element
// a browser's `getElementById`/fragment lookup lands on depends on DOM order,
// handing the attacker the trusted element's incoming links without the
// rewrite pass even being involved. The dedup pass must re-prefix the raw
// element until it is unique, and the trusted element must never change.

test("e2e: a raw id prefixing to exactly a footnote's id is repaired, and the footnote jump still resolves to the footnote", async () => {
  const out = await compileMd('<div id="fn-1">evil</div>\n\ntext[^1]\n\n[^1]: a note\n');
  // The trusted footnote list item keeps the id GFM assigned.
  assert.match(out, /"user-content-fn-1"/);
  // The footnote reference still jumps there.
  assert.match(out, /"#user-content-fn-1"/);
  // The raw div was repaired to a distinct, non-colliding id.
  assert.match(out, /"user-content-user-content-fn-1"/);
});

test("e2e: a raw id prefixing to exactly a footnote's backref id is repaired, and the backref still resolves to it", async () => {
  const out = await compileMd('<div id="fnref-1">evil</div>\n\ntext[^1]\n\n[^1]: a note\n');
  assert.match(out, /"user-content-fnref-1"/);
  assert.match(out, /"#user-content-fnref-1"/);
  assert.match(out, /"user-content-user-content-fnref-1"/);
});

test("e2e: a raw id prefixing to exactly a heading's slug is repaired, and a link to the heading still resolves to it", async () => {
  // "User content usage" slugs (github-slugger) to exactly "user-content-usage" —
  // the same string a raw `id="usage"` clobber-prefixes to.
  const out = await compileMd(
    '<div id="usage">evil</div>\n\n## User content usage\n\n[jump](#user-content-usage)\n',
  );
  // The heading keeps the plain, single-prefixed slug id, and the link
  // targets it.
  assert.match(out, /"user-content-usage"/);
  assert.match(out, /"#user-content-usage"/);
  // The raw div was repaired to a distinct, non-colliding id — nothing
  // points a link at it.
  assert.match(out, /"user-content-user-content-usage"/);
  assert.doesNotMatch(out, /"#user-content-user-content-usage"/);
});

// Every `id: "…"` value in a compiled module's source, in order — used to
// pin the exact ids raw duplicate elements ended up with.
function compiledIds(out: string): string[] {
  return [...out.matchAll(/id:\s*"([^"]*)"/g)].map((m) => m[1] ?? "");
}

// --- Duplicate raw ids: shared final id, linear output (PR #74 review, round 3, D2/D3) ---
// Naively re-deriving and re-claiming a fresh value per raw occurrence of the
// SAME bare id made N duplicates balloon to ids of length prefixLength*N each
// (quadratic output from a linear, otherwise-inert number of duplicates).
// "First claim wins, later occurrences reuse it" keeps every duplicate at one
// short, shared id — matching `main`'s existing (harmless) duplicate-id
// behavior — and, as the same fix, makes a rewritten link point at that one
// shared value (the first element in tree order, like a browser resolves a
// duplicate id) instead of whichever occurrence was collected last, and makes
// `id` beat a same-bare `name` the way the HTML fragment algorithm does.

test("e2e: 50 raw duplicates of the same bare id all share one final id, and output length stays linear in the id itself", async () => {
  const many = Array.from({ length: 50 }, () => '<div id="d">x</div>').join("\n\n");
  const out = await compileMd(`${many}\n`);
  const ids = compiledIds(out).filter((id) => id.startsWith("user-content-"));
  assert.equal(ids.length, 50, "every duplicate div kept an id");
  assert.deepEqual(
    [...new Set(ids)],
    ["user-content-d"],
    "every duplicate shares the SAME final id",
  );
  for (const id of ids) {
    // Bounded by the single-prefix length, not by (prefix length * count):
    // the regression this guards against grows this without bound as N grows.
    assert.ok(
      id.length <= "user-content-".length + 1,
      `id "${id}" must not grow with duplicate count`,
    );
  }
});

test("e2e: three raw duplicates of the same bare id share it, and a dangling link resolves to that one shared id", async () => {
  const out = await compileMd(
    '<div id="d">1</div>\n\n<div id="d">2</div>\n\n<div id="d">3</div>\n\n[jump](#d)\n',
  );
  const ids = compiledIds(out).filter((id) => id.startsWith("user-content-"));
  assert.deepEqual(ids, ["user-content-d", "user-content-d", "user-content-d"]);
  assert.match(out, /"#user-content-d"/);
});

test("e2e: a raw id and a same-bare raw <a name> share one value, matching id-beats-name fragment precedence", async () => {
  const out = await compileMd('<div id="x">1</div>\n\n<a name="x">2</a>\n\n[jump](#x)\n');
  assert.match(out, /id:\s*"user-content-x"/);
  assert.match(out, /name:\s*"user-content-x"/);
  assert.doesNotMatch(out, /user-content-user-content-x/);
  // The rewritten link lands on the shared value — an id lookup finds it
  // first per the HTML standard, so this is the div, not the <a name>.
  assert.match(out, /"#user-content-x"/);
});

// --- Empty raw id (PR #74 review, round 3, D4) -----------------------------
// `id=""` clobbers to EXACTLY the bare prefix (`bare = ""`); a collection
// guard of `id.length > prefix.length` (instead of `>=`) silently skipped
// this case, so it was never deduped and could collide with, e.g., a heading
// whose generated slug lands on the same string.

test("e2e: an empty raw id (clobbers to exactly the bare prefix) is deduped against a colliding heading id", async () => {
  const out = await compileMd('<div id="">evil</div>\n\n## User content-\n');
  // The heading (trusted, explicit id syntax) keeps the plain prefix string.
  assert.match(out, /id:\s*"user-content-"/);
  // The raw div was repaired to a distinct, non-colliding id.
  assert.match(out, /id:\s*"user-content-user-content-"/);
});

test('e2e: an empty raw id does not retarget a back-to-top `href="#"` link', async () => {
  // Collecting the empty bare value put `""` into the fragment-rewrite map,
  // and `""` never resolves as a live target, so `href="#"` looked dangling
  // and was rewritten to `#user-content-` (round 4 review, N1). A bare `#`
  // means "top of the document" and must always be left alone.
  const out = await compileMd('<div id="">a</div>\n\n[top](#)\n');
  assert.match(out, /href:\s*"#"/);
  assert.doesNotMatch(out, /href:\s*"#user-content-"/);
  // Control: the same link with no empty raw id on the page.
  const control = await compileMd("[top](#)\n");
  assert.match(control, /href:\s*"#"/);
});

// --- <a name> targets (PR #74 review, Important 1) ------------------------

test("e2e: a raw <a name> target is clobber-prefixed and its in-page link is rewritten to match", async () => {
  const out = await compileMd('<a name="cookie">x</a>\n\n[j](#cookie)\n');
  assert.match(out, /"user-content-cookie"/);
  assert.match(out, /"#user-content-cookie"/);
  assert.doesNotMatch(out, /"#cookie"/);
});

test("e2e: an id-like MDX component attribute is untouched by clobber protection", async () => {
  // A tabs block's groupId is an ordinary MDX/JSX attribute on the Tabs
  // element, never a hast `id` property; the trusted-id stash and the
  // sanitizer's clobber list must never reach into it.
  const out = await compileMd('<div class="tabs">\n\n## One\n\nbody one\n\n</div>\n');
  assert.match(out, /groupId: "coder-docs-tab:one"/);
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

test("e2e: a cards block renders as Cards with a Card per item", async () => {
  const rendered = await renderMd(
    '<div class="cards">\n\n- [Install](/install): Start with the [guide](/guide).\n- [Docs](https://coder.com/docs)\n\n</div>\n',
  );
  const cards = findAll(rendered, "Cards");
  assert.equal(cards.length, 1);
  const [install, docs] = findAll(rendered, "Card");
  assert.equal(install?.props.title, "Install");
  assert.equal(install?.props.href, "/install");
  assert.equal(collectText(install), "Start with the guide.");
  assert.equal(findAll(install, "a").length, 0);
  assert.equal(docs?.props.href, "https://coder.com/docs");
});

test("e2e: a cards block inside a tab keeps its cards in that tab", async () => {
  const rendered = await renderMd(
    '<div class="tabs">\n\n## One\n\n<div class="cards">\n\n- [Install](/install)\n\n</div>\n\n## Two\n\nbody two\n\n</div>\n',
  );
  const tabOne = findAll(rendered, "Tab").find((tab) => tab.props.value === "One");
  assert.ok(tabOne);
  assert.deepEqual(
    findAll(tabOne, "Card").map((card) => card.props.title),
    ["Install"],
  );
});

test("e2e: a cards block inside details keeps its cards in the accordion", async () => {
  const rendered = await renderMd(
    '<details><summary>More</summary>\n\n<div class="cards">\n\n- [Install](/install)\n\n</div>\n\n</details>\n',
  );
  const accordion = findAll(rendered, "Accordion")[0];
  assert.ok(accordion);
  assert.deepEqual(
    findAll(accordion, "Card").map((card) => card.props.title),
    ["Install"],
  );
});

test("e2e: a cards block with an unsafe href stays raw and renders no Cards", async () => {
  const rendered = await renderMd(
    '<div class="cards">\n\n- [Run](javascript:alert(1))\n\n</div>\n',
  );
  assert.equal(findAll(rendered, "Cards").length, 0);
  assert.equal(findAll(rendered, "Card").length, 0);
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

test("e2e: a table row inside a Premium inside a table survives intact", async () => {
  // Premium's tr/td have their table ancestor OUTSIDE the MDX node. If the
  // sanitizer detached Premium's children into their own fragment, the row
  // would lose its ancestry, unwrap to bare text, and foster-parent outside
  // the table.
  const tree = await renderMd(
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
  const premiums = findAll(tree, "Premium");
  assert.equal(premiums.length, 1);
  // The tr/td compile as elements that are Premium's OWN children — not
  // unwrapped to a bare text child, and not foster-parented out of Premium
  // into the surrounding table.
  const trs = findAll(premiums[0], "tr");
  assert.equal(trs.length, 1);
  const td = findAll(trs[0], "td")[0];
  assert.equal(td?.props.children, "premium row");
});

test("e2e: a raw HTML table keeps its <caption> as the table's first child", async () => {
  const tree = await renderMd(
    [
      '<table class="tg">',
      "<caption>",
      "Which requests between forwarded apps the dashboard allows by default.",
      "</caption>",
      "<thead>",
      '  <tr><th class="tg-0pky" scope="col">App A</th></tr>',
      "</thead>",
      "<tbody>",
      '  <tr><td class="tg-0pky">yes</td></tr>',
      "</tbody>",
      "</table>",
      "",
    ].join("\n"),
  );
  const [table] = findAll(tree, "table");
  assert.ok(table);
  const children = [table.props.children].flat();
  const elements = children.filter(isRendered);
  assert.deepEqual(
    elements.map((child) => child.type),
    ["caption", "thead", "tbody"],
  );
  assert.match(collectText(elements[0]), /allows by default/);
  assert.ok(
    children.every((child) => typeof child !== "string" || !/\S/.test(child)),
    "no caption text is left as a bare table child",
  );
});

test("e2e: fenced code keeps Shiki classes and inline token styles", async () => {
  // The config places the sanitizer before the default plugins precisely so
  // Shiki's inline styles are added after `style` stripping; a reorder would
  // silently unstyle every code block. Pin the consequence, not the order.
  const out = await compileMd("```ts\nconst x = 1;\n```\n");
  assert.match(out, /shiki/);
  assert.match(out, /style/);
});

test("e2e: conditional-content markers compile to Premium and Var elements", async () => {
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
  assert.match(out, /Premium/);
  assert.match(out, /PremiumCallout/);
  assert.match(out, /Var/);
  assert.match(out, /access_url/);
  // The callout plugin still transforms inside the gate.
  assert.match(out, /Callout/);
  // The rewritten output carries no raw marker attributes.
  assert.doesNotMatch(out, /data-cond/);
});

test("e2e: a gating marker the remark plugin does not rewrite keeps its attribute", async () => {
  // Only div markers are rewritten to an annotation component; any other
  // marker must keep its attribute so the theme's backstop rule
  // ([data-cond]{display:none}) hides the content instead of displaying it to
  // every tier. (The backstop is a visual mitigation — the bytes still ship.)
  const out = await compileMd(
    '| plan |\n| - |\n| <span data-cond="premium">premium-only</span> |\n',
  );
  assert.match(out, /"data-cond": "premium"/);
});

test("e2e: a literal </div> in an HTML comment does not leak gated content", async () => {
  // A phantom close at the comment's `</div>` would emit "Secret two." as an
  // ungated sibling — and with the marker rewritten, the CSS backstop
  // (`[data-cond]{display:none}`) could never fire.
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      "Secret one.",
      "",
      "<!-- a literal </div> in a comment -->",
      "",
      "Secret two.",
      "",
      "</div>",
      "",
      "Public tail.",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  const gated = collectText(gates[0]);
  assert.match(gated, /Secret one\./);
  assert.match(gated, /Secret two\./);
  const ungated = collectText(tree, "Premium");
  assert.doesNotMatch(ungated, /Secret/);
  assert.match(ungated, /Public tail\./);
});

test("e2e: a literal </div> in a quoted attribute value does not leak gated content", async () => {
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      "Secret one.",
      "",
      '<img alt="</div>" src="./x.png">',
      "",
      "Secret two.",
      "",
      "</div>",
      "",
      "Public tail.",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  assert.match(collectText(gates[0]), /Secret two\./);
  assert.doesNotMatch(collectText(tree, "Premium"), /Secret/);
});

test("e2e: a literal </div> in a bogus comment does not leak gated content", async () => {
  // `<?…?>`, `<!X…>`, and `<![CDATA[…]]>` are CommonMark HTML blocks (types
  // 3-5), so remark hands them to the plugin as raw html nodes — and a
  // spec-compliant HTML parser treats each as a bogus comment consumed through
  // the first `>`, swallowing the literal `</div>` inside. Counting that tag
  // would close the Premium at the phantom tag, rewrite the marker (killing the
  // `[data-cond]` CSS backstop), and ship "Secret two." ungated.
  for (const construct of [
    "<? a literal </div> in a processing instruction ?>",
    "<!X a literal </div> in a declaration >",
    "<![CDATA[ a literal </div> in a cdata section ]]>",
  ]) {
    const tree = await renderMd(
      [
        '<div data-cond="premium">',
        "",
        "Secret one.",
        "",
        construct,
        "",
        "Secret two.",
        "",
        "</div>",
        "",
        "Public tail.",
        "",
      ].join("\n"),
    );
    const gates = findAll(tree, "Premium");
    assert.equal(gates.length, 1, construct);
    const gated = collectText(gates[0]);
    assert.match(gated, /Secret one\./);
    assert.match(gated, /Secret two\./);
    const ungated = collectText(tree, "Premium");
    assert.doesNotMatch(ungated, /Secret/);
    assert.match(ungated, /Public tail\./);
  }
});

test("e2e: a literal </div> in raw-text element content does not leak gated content", async () => {
  // CommonMark HTML block type 1 hands the whole `<style>…</style>` (or
  // `<script>…</script>`) block to the plugin as one raw html node — and the
  // HTML parser tokenizes raw-text element content as text, so the literal
  // `</div>` inside never closes anything. Counting it would close the Premium at
  // the phantom tag, rewrite the marker (killing the `[data-cond]` CSS
  // backstop), and ship "Secret B." ungated. noembed/noframes are raw text to
  // parse5 even with `scriptingEnabled: false` (rehype-raw's setting), so they
  // are the same bypass via elements outside the classic list.
  for (const construct of [
    "<style>/* a literal </div> in css */</style>",
    "<script>if (a </div> b) {}</script>",
    "<textarea>a literal </div> in a textarea</textarea>",
    "<title>a literal </div> in a title</title>",
    // noembed is not in CommonMark's type-6 tag list, so a bare line would
    // parse as inline HTML and never reach the scanner; the wrapping <div>
    // starts the block and hands all three lines over as one raw html node.
    "<div>\n<noembed>a literal </div> in a noembed</noembed>\n</div>",
    "<noframes>a literal </div> in a noframes</noframes>",
  ]) {
    const tree = await renderMd(
      [
        '<div data-cond="premium">',
        "",
        construct,
        "",
        "Secret B.",
        "",
        "</div>",
        "",
        "Public tail.",
        "",
      ].join("\n"),
    );
    const gates = findAll(tree, "Premium");
    assert.equal(gates.length, 1, construct);
    assert.match(collectText(gates[0]), /Secret B\./, construct);
    const ungated = collectText(tree, "Premium");
    assert.doesNotMatch(ungated, /Secret/, construct);
    assert.match(ungated, /Public tail\./, construct);
  }
});

test("e2e: an unquoted attribute value with a quote character keeps the gate balanced", async () => {
  // The HTML tokenizer only enters a quoted state in attribute-value position;
  // `class=it's` is an ordinary unquoted value and the tag ends at `>`. A
  // scanner that treats the apostrophe as opening a quote swallows the `>`,
  // bails, and drops the inner open — the first real `</div>` then closes the
  // Premium early and "Secret B." ships ungated with the marker rewritten.
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      "<div class=it's>",
      "",
      "Secret A.",
      "",
      "</div>",
      "",
      "Secret B.",
      "",
      "</div>",
      "",
      "Public tail.",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  const gated = collectText(gates[0]);
  assert.match(gated, /Secret A\./);
  assert.match(gated, /Secret B\./);
  const ungated = collectText(tree, "Premium");
  assert.doesNotMatch(ungated, /Secret/);
  assert.match(ungated, /Public tail\./);
});

test("e2e: a truncated inner tag never closes the gate early at a later </div>", async () => {
  // The truncated node is NOT the closing one: a scanner that merely stops
  // scanning contributes 0 for this node, leaves the running depth too low,
  // and the outer Premium then closes early at the inner `</div>` — emitting
  // "Secret B." ungated with the marker rewritten (backstop dead). A finite
  // inflation (bail contributes +1) is still fail-open — see the next test.
  // And leaving the marker un-rewritten is not safe either: rehype-raw drops
  // the unterminated tag at the raw-node boundary and the real `</div>` then
  // CLOSES the marker div, pushing "Secret B." outside the CSS backstop. The
  // poisoned gate must swallow every remaining sibling — over-hiding "Public
  // tail." (fail closed), never leaking a secret.
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      '<div class="unterminated',
      "",
      "Secret A.",
      "",
      "</div>",
      "",
      "Secret B.",
      "",
      "</div>",
      "",
      "Public tail.",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  const gated = collectText(gates[0]);
  assert.match(gated, /Secret A\./);
  assert.match(gated, /Secret B\./);
  // Fail closed: the trailing public content is swallowed too, so nothing —
  // secret or not — renders outside the Premium.
  assert.match(gated, /Public tail\./);
  assert.doesNotMatch(collectText(tree, "Premium"), /Secret|Public tail/);
});

test("e2e: a truncated tag followed by extra closes never leaks past the gate", async () => {
  // Regression for the fail-open +1 bail: inflating depth by exactly one is
  // outrun by a later node holding MORE closes than the inflation covers —
  // here `</div> </div>` contributes -2, the Premium closes at the second one,
  // and "Secret C." ships ungated with the marker rewritten (backstop dead).
  // The bail must poison the whole block search instead: the depth never
  // returns to zero and the gate swallows every remaining sibling.
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      '<div class="unterminated',
      "",
      "</div> </div> Secret C.",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  assert.doesNotMatch(collectText(tree, "Premium"), /Secret/);
});

test("e2e: a <plaintext> element inside a gate never leaks past the gate", async () => {
  // `<plaintext>` switches the HTML tokenizer to raw text until EOF — no end
  // tag exists (`</plaintext>` is content), so to parse5 the gate div can
  // never close again. Counting the literal `</div>` after it would close the
  // Premium early; the scan poisons the block search instead and the gate
  // swallows everything to the end. The wrapping <div> starts the CommonMark
  // type-6 block (plaintext is not in the tag list), so all three lines reach
  // the scanner as one raw html node.
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      "<div>",
      "<plaintext></div>Secret P.",
      "</div>",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  assert.equal(findAll(tree, "Premium").length, 1);
  assert.doesNotMatch(collectText(tree, "Premium"), /Secret/);
});

test("e2e: a gate whose only close follows truncated markup swallows the block", async () => {
  // Cross-node fail-closed: the bail in the truncated node poisons the depth,
  // so the single real `</div>` no longer closes the Premium and the gate
  // swallows everything to the end instead. (Keeping the marker un-rewritten
  // would not do: rehype-raw drops the unterminated tag at the raw-node
  // boundary, so that same `</div>` would close the kept marker div and any
  // later sibling would render outside the CSS backstop.)
  const tree = await renderMd(
    [
      '<div data-cond="premium">',
      "",
      '<div class="unterminated',
      "",
      "Secret A.",
      "",
      "</div>",
      "",
    ].join("\n"),
  );
  const gates = findAll(tree, "Premium");
  assert.equal(gates.length, 1);
  assert.match(collectText(gates[0]), /Secret A\./);
  assert.doesNotMatch(collectText(tree, "Premium"), /Secret/);
});

test("e2e: an unclosed gate marker fails closed as an un-rewritten data-cond div", async () => {
  // With no well-formed close, buildGate leaves the marker alone; the sanitizer
  // keeps `data-cond` on the div, so the theme CSS hides the content.
  const tree = await renderMd('<div data-cond="premium">\n\nSecret body.\n\nNo close tag.\n');
  assert.equal(findAll(tree, "Premium").length, 0);
  const divs = findAll(tree, "div").filter((div) => div.props["data-cond"] === "premium");
  assert.equal(divs.length, 1);
  assert.match(collectText(divs[0]), /Secret body\./);
});

test("e2e: an image-only tab heading gets its label from the alt text", async () => {
  // `flattenText` on `### ![Docker](…)` is empty, and `<Tab value="">` throws
  // in fumadocs-ui at prerender; the alt text must become the label instead.
  const tree = await renderMd(
    '<div class="tabs">\n\n### ![Docker](./icon.png)\n\ndocker body\n\n### CLI\n\ncli body\n\n</div>\n',
  );
  const values = findAll(tree, "Tab").map((tab) => tab.props.value);
  assert.deepEqual(values, ["Docker", "CLI"]);
});

test("e2e: an accordion title with character references renders the literal text once", async () => {
  const tree = await renderMd(
    "<details><summary>Use &lt;code&gt; blocks</summary>\n\nbody\n\n</details>\n",
  );
  const accordions = findAll(tree, "Accordion");
  assert.equal(accordions.length, 1);
  assert.equal(accordions[0]?.props.title, "Use <code> blocks");
});

test("e2e: a callout's search record omits the alert marker", async () => {
  const file = await compileMdFile("> [!WARNING]\n> careful here\n\n> [!NOTE]\n> second\n> line\n");
  const records = (file.data as { structuredData: { contents: { content: string }[] } })
    .structuredData.contents;
  assert.deepEqual(
    records.map((record) => record.content),
    ["careful here", "second\nline"],
  );
});

test("e2e: premium content renders in the page body and is searchable, but its callout is not", async () => {
  // Premium content is public documentation of a paid feature, so unlike an
  // Experimental block it is not withheld from `remarkStructure`'s
  // structuredData. Only the `PremiumCallout` label is excluded, the same way
  // an `Experimental` block's body is (see the runtime-Experimental test
  // below).
  const file = await compileMdFile(
    [
      "# Title",
      "",
      "Public paragraph.",
      "",
      '<div data-cond="premium">',
      "",
      "## Premium heading",
      "",
      "Premium-only body.",
      "",
      "</div>",
      "",
      "Trailing public paragraph.",
      "",
    ].join("\n"),
  );
  const out = String(file);
  assert.match(out, /Premium/);
  assert.match(out, /Premium-only body/);

  const structuredData = JSON.stringify(file.data.structuredData);
  assert.match(structuredData, /Premium-only body/);
  assert.match(structuredData, /Premium heading/);
  assert.doesNotMatch(structuredData, /Requires a Coder Premium license/);
  // Ungated siblings on both sides of the block are still indexed.
  assert.match(structuredData, /Public paragraph/);
  assert.match(structuredData, /Trailing public paragraph/);
});

test("e2e: a gate closer indented into a list item is un-rewritten, and the validator says so", async () => {
  // The `</div>` is a child of the list item, not a root-level html sibling, so
  // the rewrite never finds it: the marker stays and the theme hides the block
  // from every reader. The sync-time validator must reach the same verdict
  // from the same mdast (PR #57 review, finding 2) — a flat text scan found
  // the `</div>` and reported nothing.
  const md = '<div data-cond="premium">\n\n- Step one\n\n  </div>\n';
  const tree = await renderMd(md);
  assert.equal(findAll(tree, "Premium").length, 0);
  const divs = findAll(tree, "div").filter((div) => div.props["data-cond"] === "premium");
  assert.equal(divs.length, 1, "the marker div survives un-rewritten");
  const defects = findConditionalMarkerDefects(md);
  assert.equal(defects.length, 1);
  assert.match(defects[0]?.reason ?? "", /never closed/);
});

test("static compile of the fixture page keeps the premium body, labels it, and emits no runtime component", async () => {
  const md = '<div data-cond="premium">\n\nPremium body.\n\n</div>\n\nPublic body.\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
  });
  assert.equal(findAll(rendered, "PremiumNote").length, 1);
  assert.equal(findAll(rendered, "Premium").length, 0);
  assert.match(collectText(rendered), /Premium body\./);
  assert.match(
    collectText(findAll(rendered, "PremiumCallout")[0]),
    /Requires a Coder Premium license/,
  );
});

test("premium_callout frontmatter replaces the default callout through the real pipeline", async () => {
  const md = '<div data-cond="premium">\n\nBody.\n\n</div>\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
    frontmatter: {
      premium_callout: "Custom <em>note</em> with [a link](https://coder.com/pricing).",
    },
  });
  const callout = findAll(rendered, "PremiumCallout")[0];
  assert.match(collectText(callout), /Custom note with a link/);
  assert.equal(findAll(callout, "em").length, 1);
});

test("the runtime compile emits Experimental with the page's display name and excludes it from structuredData", async () => {
  const md = '<div data-feature="mcp-server-http">\n\nFlag body.\n\n</div>\n\nPublic.\n';
  const file = await compileMdFile(md, {
    frontmatter: { experiments: { "mcp-server-http": "MCP HTTP Server" } },
  });
  assert.match(String(file), /displayName: "MCP HTTP Server"/);
  const structured = JSON.stringify(
    (file.data as { frontmatter?: unknown; structuredData?: unknown }).structuredData ?? "",
  );
  assert.doesNotMatch(structured, /Flag body/);
  assert.match(structured, /Public/);
});

test("a static premium context splices the premium body in place with no label", async () => {
  const context: StaticDocsRenderContext = { license: "premium", features: "all", vars: {} };
  const md = '<div data-cond="premium">\n\nPremium body.\n\n</div>\n\nPublic body.\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({ renderContext: context }),
  });
  assert.equal(findAll(rendered, "PremiumNote").length, 0);
  assert.equal(findAll(rendered, "PremiumCallout").length, 0);
  assert.equal(findAll(rendered, "Premium").length, 0);
  assert.match(collectText(rendered), /Premium body\./);
  assert.match(collectText(rendered), /Public body\./);
});

test("no static context can strip an experimental block from the export", async () => {
  // `features` is the literal "all" (@coder/docs-config), so a static compile
  // has no way to express "this flag is off" and therefore no way to delete
  // content. A premium context is the strictest case: it drops the premium
  // LABEL and still keeps every experimental block, labelled.
  const context: StaticDocsRenderContext = { license: "premium", features: "all", vars: {} };
  const md = '<div data-feature="mcp-server-http">\n\nFlag body.\n\n</div>\n\nPublic body.\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({ renderContext: context }),
  });
  assert.equal(findAll(rendered, "ExperimentalNote").length, 1);
  assert.equal(findAll(rendered, "Experimental").length, 0);
  assert.match(collectText(rendered), /Flag body/);
  assert.match(collectText(rendered), /Public body\./);
});

test("e2e: step headings keep their numbers in the exported TOC after rehype-raw", async () => {
  // rehype-raw turns `remarkSteps`' numeric `data-fd-step` into a `dataFdStep` string.
  const md = "## Install [step]\n\n<p>Raw HTML.</p>\n\n## Configure [step]\n\n## Next steps\n";
  const resolved = await applyMdxPreset(coderMdxOptions)("bundler");
  const processor = createProcessor({ ...resolved, format: "md", outputFormat: "function-body" });
  const code = String(
    await processor.process({ value: md, path: "e2e.md", data: { frontmatter: {} } }),
  );
  const mod = await run(code, { Fragment: "Fragment", jsx, jsxs: jsx, baseUrl: import.meta.url });
  const toc = (mod as unknown as { toc: { url: string; _step?: number }[] }).toc;
  assert.deepEqual(
    toc.map(({ url, _step }) => ({ url, _step })),
    [
      { url: "#install", _step: 1 },
      { url: "#configure", _step: 2 },
      { url: "#next-steps", _step: undefined },
    ],
  );
});

test("local images carry their intrinsic size through the sanitizer", async () => {
  const md =
    '![Hero](/images/hero.png)\n\n<img src="/images/hero.png" width="400" alt="raw">\n\n![Other](/images/other.png)\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({
      imageSizes: { "/images/hero.png": { width: 1600, height: 900 } },
    }),
  });
  const imgs = findAll(rendered, "img").map((node) => node.props);
  assert.equal(imgs.length, 3);
  assert.deepEqual([Number(imgs[0]?.width), Number(imgs[0]?.height)], [1600, 900]);
  assert.deepEqual([Number(imgs[1]?.width), Number(imgs[1]?.height)], [400, 225]);
  assert.deepEqual([imgs[2]?.width, imgs[2]?.height], [undefined, undefined]);
});

test("e2e: a table's ✅/❌ cells compile to Phosphor icons, not the emoji", async () => {
  // The search-index snapshot (structuredData) is taken at the remark stage,
  // before this rehype plugin runs, and keeps the raw emoji by design (see
  // processed-markdown.ts); only the rendered tree is asserted here.
  const md = "| Feature | Supported |\n| --- | --- |\n| Widgets | ✅ |\n| Gadgets | ❌ |\n";
  const rendered = await renderMd(md);
  const svgs = findAll(rendered, "svg");
  assert.equal(svgs.length, 2);
  assert.deepEqual(
    svgs.map((s) => s.props.className),
    ["docs-emoji-check", "docs-emoji-x"],
  );
  const spans = findAll(rendered, "span");
  assert.deepEqual(
    spans.map((s) => collectText(s)),
    ["Yes", "No"],
  );
  assert.doesNotMatch(collectText(rendered), /✅/);
  assert.doesNotMatch(collectText(rendered), /❌/);
});

test("e2e: prose ✅ compiles to an icon with an equivalent screen-reader label", async () => {
  // The search-index snapshot (structuredData) is taken at the remark stage,
  // before this rehype plugin runs, and keeps the raw emoji by design (see
  // processed-markdown.ts); only the rendered tree is asserted here.
  const rendered = await renderMd("✅ **Verify Installation**: run the command.\n");
  assert.equal(findAll(rendered, "svg").length, 1);
  assert.match(collectText(rendered), /Check mark/);
  assert.doesNotMatch(collectText(rendered), /✅/);
});

test("e2e: inline code with a {:lang} marker is highlighted and plain inline code is not", async () => {
  const tree = await renderMd("Run `kubectl get pods{:sh}`, then check `status`.\n");
  const [highlighted, plain] = findAll(tree, "code");
  assert.ok(highlighted && plain);
  assert.match(String(highlighted.props.className), /\bshiki\b/);
  assert.equal(collectText(highlighted), "kubectl get pods");
  assert.ok(findAll(highlighted.props.children, "span").some((span) => span.props.style));
  assert.equal(plain.props.className, undefined);
  assert.equal(plain.props.children, "status");
});

test("e2e: inline code and a fenced code block keep the literal emoji", async () => {
  const out = await compileMd("Use `✅` as a marker.\n\n```\n- [x] ✅ done\n```\n");
  assert.doesNotMatch(out, /docs-emoji-check/);
  assert.match(out, /✅/);
});

// The Releases page's schedule section as coder/coder main carried it on
// 2026-09-30, stale row and all.
const LEGACY_RELEASES_SECTION = `## Release schedule
<!-- Autogenerated release calendar from scripts/update-release-calendar.sh -->
<!-- RELEASE_CALENDAR_START -->
| Release name                                     | Release Date       | Status                   | Latest Release                                                   |
|--------------------------------------------------|--------------------|--------------------------|------------------------------------------------------------------|
| [2.29](https://coder.com/changelog/coder-2-29)   | December 02, 2025  | Extended Support Release | [v2.29.19](https://github.com/coder/coder/releases/tag/v2.29.19) |
| [2.35](https://coder.com/changelog/coder-2-35-1) | July 07, 2026      | Security Support         | [v2.35.6](https://github.com/coder/coder/releases/tag/v2.35.7)   |
| 2.38                                             |                    | Not Released             | N/A                                                              |
<!-- RELEASE_CALENDAR_END -->

> [!TIP]
> We publish a preview image on each commit to the \`main\` branch.
`;

const RELEASES_MARKER_SECTION = `## Release schedule

<div data-releases-table>

Refer to [GitHub releases](https://github.com/coder/coder/releases) for the latest patch of each release.

</div>

After the table.
`;

const SCHEDULE: ReleaseSchedule = {
  schemaVersion: 1,
  generatedAt: "2026-09-30T12:00:00.000Z",
  rows: [
    {
      minor: "2.35",
      status: "security",
      esr: false,
      releasedAt: "2026-07-07T19:16:29Z",
      firstTag: "v2.35.1",
      latestTag: "v2.35.8",
    },
    {
      minor: "2.36",
      status: "stable",
      esr: true,
      releasedAt: "2026-08-04T10:36:41Z",
      firstTag: "v2.36.0",
      latestTag: "v2.36.6",
    },
    {
      minor: "2.37",
      status: "unreleased",
      esr: false,
      releasedAt: null,
      firstTag: null,
      latestTag: null,
    },
  ],
};

const withSchedule = createCoderMdxOptions({
  renderContext: STATIC_DOCS_RENDER_CONTEXT,
  releaseSchedule: SCHEDULE,
  releaseScheduleUrl: "/beta-docs/releases.json",
});

// What the sync hands the compile for a page carrying the legacy calendar.
const synced = (md: string) => stripHtmlComments(rewriteLegacyReleaseCalendar(md)).content;

test("e2e: the legacy release calendar region becomes one ReleasesTable with the build-time schedule", async () => {
  const tree = await renderMd(synced(LEGACY_RELEASES_SECTION), { options: withSchedule });
  const tables = findAll(tree, "ReleasesTable");
  assert.equal(tables.length, 1);
  const [table] = tables as [Rendered];
  assert.deepEqual(JSON.parse(String(table.props.schedule)), SCHEDULE);
  assert.equal(table.props.refreshUrl, "/beta-docs/releases.json");
  const text = collectText(tree);
  assert.doesNotMatch(text, /v2\.35\.6|v2\.29\.19|December 02, 2025/);
  assert.match(text, /We publish a preview image/);
});

test("e2e: ReleasesTable carries the schedule as a Markdown table for search and the twin", async () => {
  const tree = await renderMd(RELEASES_MARKER_SECTION, { options: withSchedule });
  const [table] = findAll(tree, "ReleasesTable") as [Rendered];
  const cells = findAll(table.props.children, "td").map((td) => collectText(td));
  assert.deepEqual(cells, [
    "2.35",
    "July 07, 2026",
    "Security Support",
    "v2.35.8",
    "2.36",
    "August 04, 2026",
    "Stable (ESR)",
    "v2.36.6",
    "2.37",
    "",
    "Not Released",
    "N/A",
  ]);
  const headers = findAll(table.props.children, "th");
  assert.equal(headers.length, 4);
  assert.ok(headers.every((th) => th.props.scope === "col"));
  const hrefs = findAll(table.props.children, "a").map((a) => a.props.href);
  assert.ok(hrefs.includes("https://github.com/coder/coder/releases/tag/v2.36.6"));
  assert.match(collectText(table), /as of September 30, 2026/);
  const text = collectText(tree);
  assert.doesNotMatch(text, /Refer to GitHub releases/);
  assert.match(text, /After the table\./);
});

test("e2e: without a schedule the page renders exactly as authored", async () => {
  const options = createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT });
  const marker = await renderMd(RELEASES_MARKER_SECTION, { options });
  assert.deepEqual(findAll(marker, "ReleasesTable"), []);
  assert.match(collectText(marker), /Refer to GitHub releases/);
  // A legacy page falls back to the same link rather than its stale table.
  const legacy = await renderMd(synced(LEGACY_RELEASES_SECTION), { options });
  assert.deepEqual(findAll(legacy, "ReleasesTable"), []);
  assert.match(collectText(legacy), /Refer to GitHub releases/);
  assert.doesNotMatch(collectText(legacy), /v2\.29\.19/);
});

test("e2e: an unclosed marker is left alone", async () => {
  const unclosed = await renderMd("<div data-releases-table>\n\nFallback text.\n", {
    options: withSchedule,
  });
  assert.deepEqual(findAll(unclosed, "ReleasesTable"), []);
  assert.match(collectText(unclosed), /Fallback text/);
});

test("e2e: the offline export gets the table without a refresh URL", async () => {
  const offline = createCoderMdxOptions({
    renderContext: STATIC_DOCS_RENDER_CONTEXT,
    releaseSchedule: SCHEDULE,
  });
  const [table] = findAll(
    await renderMd(RELEASES_MARKER_SECTION, { options: offline }),
    "ReleasesTable",
  ) as [Rendered];
  assert.equal(table.props.refreshUrl, undefined);
});

test("e2e: a GFM task item's checkbox is wrapped in a label with the item's text", async () => {
  const tree = await renderMd("- [ ] `POST /chats` creates a chat\n- [x] Done\n  - nested note\n");
  const labels = findAll(tree, "label");
  assert.equal(labels.length, 2);
  assert.equal(findAll(labels[0], "input").length, 1);
  assert.equal(collectText(labels[0]).trim(), "POST /chats creates a chat");
  assert.equal(collectText(labels[1]).trim(), "Done");
});

test("e2e: a task item's label stops before a callout or other block nested under it", async () => {
  const tree = await renderMd(
    "- [ ] Check this\n  > [!NOTE]\n  > Read the note.\n- [ ] Define terms\n  <dl><dt>Term</dt><dd>Meaning</dd></dl>\n",
  );
  const labels = findAll(tree, "label");
  assert.equal(labels.length, 2);
  assert.equal(collectText(labels[0]).trim(), "Check this");
  assert.equal(findAll(labels[0], "Callout").length, 0);
  assert.equal(collectText(labels[1]).trim(), "Define terms");
  assert.equal(findAll(labels[1], "dl").length, 0);
});

test("e2e: a task item's label keeps an emoji icon and the text on both sides of it", async () => {
  const tree = await renderMd(
    "- [x] ✅ Supported on Linux\n- [ ] Works ❌ not on Windows\n- [ ] <strike>Old</strike> and <tt>new</tt> flags\n",
  );
  const labels = findAll(tree, "label");
  assert.equal(labels.length, 3);
  assert.equal(findAll(labels[0], "svg").length, 1);
  assert.equal(collectText(labels[0]).trim(), "Check mark Supported on Linux");
  assert.equal(findAll(labels[1], "svg").length, 1);
  assert.equal(collectText(labels[1]).trim(), "Works Cross mark not on Windows");
  assert.equal(collectText(labels[2]).trim(), "Old and new flags");
});

test("e2e: a fence or raw code block naming an inherited object key compiles as plain text", async () => {
  for (const lang of ["constructor", "__proto__", "toString"]) {
    const fenced = await compileMd(`\`\`\`${lang}\nlet x = 1\n\`\`\`\n`);
    assert.match(fenced, /className: "shiki /, lang);
    const raw = await compileMd(`<pre><code class="language-${lang}">let x = 1</code></pre>\n`);
    assert.match(raw, /className: "shiki /, lang);
  }
});

test("e2e: inline code whose {:lang} marker names an inherited object key compiles as plain text", async () => {
  for (const lang of ["constructor", "__proto__", "toString"]) {
    const tree = await renderMd(`Run \`let x = 1{:${lang}}\` now.\n`);
    const [code] = findAll(tree, "code");
    assert.ok(code, lang);
    assert.equal(collectText(code), "let x = 1", lang);
  }
});

test("e2e: a fence in a language Shiki bundles is still highlighted", async () => {
  const out = await compileMd("```go\npackage main\n```\n");
  assert.match(out, /--shiki-/);
});

// --- Heading ids that would clobber a page global ---------------------------

test("e2e: a heading cannot choose its own id, so a global's name never becomes one", async () => {
  for (const id of ["__next_f", "dataLayer", "Osano"]) {
    const out = await compileMd(`## Section [#${id}]\n`);
    assert.doesNotMatch(out, new RegExp(`id:\\s*"${id}"`), id);
    assert.match(out, /id:\s*"section-/, id);
    assert.match(out, new RegExp(`\\[#${id}\\]`), `${id} stays visible as heading text`);
  }
});

test("e2e: a heading whose text slugs to a Next.js bootstrap global gets a prefixed id", async () => {
  const out = await compileMd("## __next_f\n\n[jump](#__next_f)\n");
  assert.doesNotMatch(out, /id:\s*"__next_f"/);
  assert.match(out, /id:\s*"user-content-__next_f"/);
});

test("e2e: ordinary heading ids stay bare, including ones with underscores", async () => {
  const out = await compileMd(
    "## Install\n\n## Create a template_file\n\n### __Host prefix cookies\n",
  );
  assert.match(out, /id:\s*"__host-prefix-cookies"/);
  assert.match(out, /id:\s*"install"/);
  assert.match(out, /id:\s*"create-a-template_file"/);
});

test("e2e: the step id the sync writes becomes the heading's id and leaves its text", async () => {
  const tree = await renderMd(
    "## Install and start Coder [#step-2-install-and-start-coder] [step]\n",
  );
  const [heading] = findAll(tree, "h2") as [Rendered];
  assert.equal(heading.props.id, "step-2-install-and-start-coder");
  assert.equal(collectText(heading).trim(), "Install and start Coder");
});

test("e2e: an author's [#id] stays text unless it is a sync-shaped step id on a step heading", async () => {
  for (const md of [
    "## Section [#step-1-section]\n",
    "## Section [#Step-1-Section] [step]\n",
    "## Section [#__next_f] [step]\n",
    "## Section [#step-1-a b] [step]\n",
  ]) {
    const tree = await renderMd(md);
    const [heading] = findAll(tree, "h2") as [Rendered];
    assert.match(String(heading.props.id), /^section-/, md);
    assert.match(collectText(heading), /\[#/, md);
  }
});

test("e2e: a tab whose label slugs to a Next.js bootstrap global gets a prefixed panel id", async () => {
  const tree = await renderMd(
    '<div class="tabs">\n\n## __next_f\n\nOne\n\n## Other\n\nTwo\n\n</div>\n',
  );
  const ids = findAll(tree, "Tab").map((tab) => tab.props.id);
  assert.deepEqual(ids, ["user-content-__next_f", "other"]);
});

function searchRecords(file: Awaited<ReturnType<typeof compileMdFile>>): string {
  return JSON.stringify((file.data as { structuredData: unknown }).structuredData);
}

const IN_BLOCKQUOTE = (gate: string, body: string) =>
  `> Quote intro.\n>\n> <div ${gate}>\n>\n> ${body}\n>\n> </div>\n\nPublic.\n`;

test("e2e: an Experimental block inside a blockquote stays out of the blockquote's search record", async () => {
  const frontmatter = { experiments: { f: "F" } };
  for (const md of [
    IN_BLOCKQUOTE('data-feature="f"', "SECRET_BQ."),
    `- item\n\n  ${IN_BLOCKQUOTE('data-feature="f"', "SECRET_BQ.").split("\n").join("\n  ")}`,
  ]) {
    const records = searchRecords(await compileMdFile(md, { frontmatter }));
    assert.doesNotMatch(records, /SECRET_BQ/);
    assert.doesNotMatch(records, /Experimental/);
    assert.match(records, /Quote intro/);
    assert.match(records, /Public/);
  }
});

test("e2e: a gate nested inside a blockquoted Experimental block stays out of the search record", async () => {
  const md = [
    "> Intro.",
    ">",
    '> <div data-feature="f">',
    ">",
    '> <div data-cond="premium">',
    "> SECRET_NESTED",
    "> </div>",
    ">",
    "> </div>",
    "",
  ].join("\n");
  const records = searchRecords(
    await compileMdFile(md, { frontmatter: { experiments: { f: "F" } } }),
  );
  assert.doesNotMatch(records, /SECRET_NESTED/);
  assert.match(records, /Intro/);
});

test("e2e: a Premium gate inside a blockquote keeps its body but no tag or callout text in search", async () => {
  const records = searchRecords(
    await compileMdFile(IN_BLOCKQUOTE('data-cond="premium"', "PREMIUM_BQ.")),
  );
  assert.match(records, /PREMIUM_BQ/);
  assert.doesNotMatch(records, /Premium(Note|Callout)?>|<Premium/);
  assert.doesNotMatch(records, /Requires a Coder Premium license/);
  assert.doesNotMatch(records, /data-cond/);
});

test("e2e: a static context's gate tags stay out of search records too", async () => {
  const context: StaticDocsRenderContext = { license: "oss", features: "all", vars: {} };
  const options = createCoderMdxOptions({ renderContext: context });
  for (const gate of ['data-cond="premium"', 'data-feature="f"']) {
    const records = searchRecords(
      await compileMdFile(IN_BLOCKQUOTE(gate, "BODY_TEXT."), { options }),
    );
    assert.match(records, /BODY_TEXT/);
    assert.doesNotMatch(records, /<(Premium|Experimental)|Requires a Coder Premium license/);
  }
});

test("e2e: a file-relative .md card is rewritten by the sync and renders as a route card", async () => {
  const rewritten = rewriteContent(
    '<div class="cards">\n\n- [Requirements](./server/requirements.md): What the server needs.\n\n</div>\n',
    "install/index.md",
    {
      imageRemote: "",
      resolveMd: (rel: string) =>
        rel === "install/server/requirements.md" ? "/install/server/requirements" : null,
      copyImage: () => null,
    },
  );
  assert.ok(rewritten.includes("](/install/server/requirements)"));
  const [card] = findAll(await renderMd(rewritten), "Card");
  assert.equal(card?.props.href, "/install/server/requirements");
});

// Pins a known limitation, not a requirement: flip this when card text is indexed.
test("e2e: a card's description is not in the page's search records", async () => {
  const file = await compileMdFile(
    '## Next\n\n<div class="cards">\n\n- [Install](/install): Start here.\n\n</div>\n',
  );
  const records = (file.data as { structuredData: { contents: { content: string }[] } })
    .structuredData.contents;
  assert.equal(JSON.stringify(records).includes("Start here."), false);
});
