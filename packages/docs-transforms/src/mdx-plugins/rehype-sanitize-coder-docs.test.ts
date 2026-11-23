import assert from "node:assert/strict";
import test from "node:test";
import { raw } from "hast-util-raw";
import { toHtml } from "hast-util-to-html";
import { defaultSchema } from "hast-util-sanitize";
import {
  MDX_PASSTHROUGH_TYPES,
  coderSanitizeSchema,
  rehypeProtectTrustedIds,
  rehypeRestoreTrustedIds,
  rehypeSanitizeCoderDocs,
  type HastNode,
} from "./rehype-sanitize-coder-docs.js";

// The dangerous input in production is the raw HTML that `rehype-raw` reparses
// out of the `.md` corpus. `hast-util-raw`'s `raw()` is exactly what `rehype-raw`
// runs, so reparsing a `raw` node here reproduces the real attacker surface: an
// author's literal HTML becoming live hast elements. Sanitize it and serialize
// back to HTML to assert on what would ship in the static export.
function sanitizeHtml(html: string): string {
  const tree = raw({ type: "root", children: [{ type: "raw", value: html }] });
  rehypeSanitizeCoderDocs()(tree as unknown as HastNode);
  return toHtml(tree);
}

function sanitizeTree(tree: HastNode): HastNode {
  rehypeSanitizeCoderDocs()(tree);
  return tree;
}

function findElements(node: HastNode, tagName: string): HastNode[] {
  const own = node.type === "element" && node.tagName === tagName ? [node] : [];
  return [...own, ...(node.children ?? []).flatMap((child) => findElements(child, tagName))];
}

const textOf = (node: HastNode): string =>
  typeof node.value === "string" ? node.value : (node.children ?? []).map(textOf).join("");

// Runs the full trusted-id chain the pipeline wires in `mdx-config.ts`:
// protect (pre-raw) -> rehype-raw -> sanitize -> restore. `preRawTree` is the
// hast produced by the remark-rehype bridge, i.e. what a real compile hands
// `rehypeProtectTrustedIds` — headings/footnotes already carry `id`, raw HTML
// is still a `raw` string node.
function compilePipeline(preRawTree: HastNode): HastNode {
  const file = { data: {} as Record<string, unknown> };
  rehypeProtectTrustedIds()(preRawTree, file);
  const reparsed = raw(preRawTree as never) as unknown as HastNode;
  rehypeSanitizeCoderDocs()(reparsed);
  rehypeRestoreTrustedIds()(reparsed, file);
  return reparsed;
}

test("strips <script>, keeping surrounding content", () => {
  const out = sanitizeHtml("<p>ok</p><script>alert(1)</script>");
  assert.match(out, /<p>ok<\/p>/);
  assert.doesNotMatch(out, /<script/i);
  assert.doesNotMatch(out, /alert\(1\)/);
});

test("strips event-handler attributes but keeps the element and src", () => {
  const out = sanitizeHtml('<img src="/a.png" alt="x" onerror="alert(1)">');
  assert.match(out, /<img/i);
  assert.match(out, /src="\/a\.png"/);
  assert.doesNotMatch(out, /onerror/i);
});

test("removes <iframe> entirely", () => {
  const out = sanitizeHtml('<iframe src="https://evil.example"></iframe>');
  assert.doesNotMatch(out, /<iframe/i);
  assert.doesNotMatch(out, /evil\.example/);
});

test("strips inline style", () => {
  const out = sanitizeHtml('<p style="color:red">hi</p>');
  assert.match(out, /<p>hi<\/p>/);
  assert.doesNotMatch(out, /style=/i);
});

test("drops class and clobber-prefixes a raw HTML id", () => {
  // This is exactly the DOM-clobbering vector the schema guards against: an
  // untrusted `<div id="foo">` becomes `id="user-content-foo"` so it cannot
  // shadow a same-named `window`/`document` property. (Trusted ids — headings,
  // footnotes — never reach `rehypeSanitizeCoderDocs` in this raw form; they
  // are stashed by `rehypeProtectTrustedIds` before `rehype-raw` runs, which
  // this helper does not exercise. See `mdx-config.e2e.test.ts` for those.)
  const out = sanitizeHtml('<div class="tabs" id="foo">x</div>');
  assert.doesNotMatch(out, /class=/i);
  assert.match(out, /id="user-content-foo"/);
});

test("clobber-prefixes a raw HTML name attribute", () => {
  const out = sanitizeHtml('<a name="cookie">x</a>');
  assert.match(out, /name="user-content-cookie"/);
});

test("drops javascript: href on a raw anchor", () => {
  const out = sanitizeHtml('<a href="javascript:alert(1)">x</a>');
  assert.match(out, /<a[^>]*>x<\/a>/);
  assert.doesNotMatch(out, /javascript:/i);
});

test("drops obfuscated javascript: href with embedded control characters", () => {
  // hast-util-sanitize normalizes the URL before the protocol check, so a tab
  // inside the scheme does not smuggle it past the allowlist: the whole href is
  // dropped rather than left for the browser to collapse back to javascript:.
  const out = sanitizeHtml('<a href="java\tscript:alert(1)">x</a>');
  assert.match(out, /<a[^>]*>x<\/a>/);
  assert.doesNotMatch(out, /href=/i);
  assert.doesNotMatch(out, /alert/i);
});

test("strips a nested <script> even when its wrapper element is unknown", () => {
  const out = sanitizeHtml("<svg><script>alert(1)</script></svg>");
  assert.doesNotMatch(out, /<script/i);
  assert.doesNotMatch(out, /<svg/i);
  assert.doesNotMatch(out, /alert\(1\)/);
});

test("keeps <video> and its <source>/<track> children (the shape the corpus uses)", () => {
  const out = sanitizeHtml(
    '<video autoplay playsinline loop>\n  <source src="/demo.mp4" type="video/mp4">\n  <track kind="captions" src="/demo.vtt">\nfallback\n</video>',
  );
  assert.match(out, /<video/i);
  assert.match(out, /autoplay/i);
  assert.match(out, /playsinline/i);
  assert.match(out, /<source/i);
  assert.match(out, /src="\/demo\.mp4"/);
  assert.match(out, /type="video\/mp4"/);
  assert.match(out, /<track/i);
  assert.match(out, /kind="captions"/);
});

test("blocks a javascript: src on a <source> inside an allowed <video>", () => {
  const out = sanitizeHtml('<video controls><source src="javascript:alert(1)"></video>');
  assert.match(out, /<video/i);
  assert.doesNotMatch(out, /javascript:/i);
});

test("preserves <table> structure the corpus relies on", () => {
  const out = sanitizeHtml(
    "<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>C</td></tr></tbody></table>",
  );
  assert.match(out, /<table>/);
  assert.match(out, /<th>H<\/th>/);
  assert.match(out, /<td>C<\/td>/);
});

test("keeps a table's <caption> as its first child instead of unwrapping its text", () => {
  const tree = raw({
    type: "root",
    children: [
      {
        type: "raw",
        value: [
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
        ].join("\n"),
      },
    ],
  }) as unknown as HastNode;
  const [table] = findElements(sanitizeTree(tree), "table");
  assert.ok(table);
  const children = table.children ?? [];
  assert.ok(
    children.every((child) => child.type !== "text" || !/\S/.test(textOf(child))),
    "no caption text is left as a bare table child",
  );
  const elements = children.filter((child) => child.type === "element");
  assert.deepEqual(
    elements.map((child) => child.tagName),
    ["caption", "thead", "tbody"],
  );
  assert.match(textOf(elements[0] as HastNode), /allows by default/);
});

test("unwraps a <caption> that has no table ancestor", () => {
  // parse5 already drops a raw `<caption>` outside a table, so build the tree directly.
  const tree = sanitizeTree({
    type: "root",
    children: [
      {
        type: "element",
        tagName: "div",
        properties: {},
        children: [
          {
            type: "element",
            tagName: "caption",
            properties: {},
            children: [{ type: "text", value: "stray" }],
          },
        ],
      },
    ],
  });
  assert.equal(findElements(tree, "caption").length, 0);
  assert.equal(textOf(tree), "stray");
});

test("preserves data-fd-step on headings so the numbered-steps TOC keeps its numbers", () => {
  const out = sanitizeHtml('<h2 data-fd-step="3">Title</h2>');
  assert.match(out, /data-fd-step="3"/);
});

test("strips data-fd-step from non-heading elements (raw HTML cannot forge steps)", () => {
  const out = sanitizeHtml('<p data-fd-step="99">not a step</p>');
  assert.match(out, /<p>not a step<\/p>/);
  assert.doesNotMatch(out, /data-fd-step/);
});

test("admits the gating marker attributes on every element (fail closed)", () => {
  // The gating markers (a deliberate decision, recorded in the tracker) must
  // survive sanitize so the theme's
  // fail-closed rule (`[data-cond],[data-feature]{display:none}`) can hide any
  // marker the remark plugin did not rewrite. Stripping the attribute from a
  // non-div element would keep the content but lose the marker — gating would
  // fail OPEN. A stray marker attribute can only hide content, never reveal it.
  const kept = sanitizeHtml('<div data-cond="premium">x</div><div data-feature="f">y</div>');
  assert.match(kept, /data-cond="premium"/);
  assert.match(kept, /data-feature="f"/);
  assert.match(sanitizeHtml('<span data-cond="premium">x</span>'), /data-cond="premium"/);
  assert.match(
    sanitizeHtml('<table><tbody><tr><td data-cond="premium">x</td></tr></tbody></table>'),
    /<td data-cond="premium">x<\/td>/,
  );
});

test("admits the var marker attribute on span only", () => {
  // Unlike the gating attributes, data-var has no fail-closed CSS backstop to
  // feed (Var renders content rather than hiding it), so it stays scoped to
  // the one element the authoring convention uses.
  assert.match(sanitizeHtml('<span data-var="access_url"></span>'), /data-var="access_url"/);
  assert.doesNotMatch(sanitizeHtml('<p data-var="access_url">x</p>'), /data-var/);
});

// --- Trusted-id protection ------------------------------------------------
// Unit-level pins for `rehypeProtectTrustedIds`/`rehypeRestoreTrustedIds`
// exercising the same chain `mdx-config.ts` wires (see `compilePipeline`
// above); `mdx-config.e2e.test.ts` exercises the same behavior through a real
// `.md` compile.

test("a heading id set before rehype-raw survives clobber protection untouched", () => {
  const heading: HastNode = {
    type: "element",
    tagName: "h2",
    properties: { id: "usage" },
    children: [{ type: "text", value: "Usage" }],
  };
  const tree: HastNode = { type: "root", children: [heading] };
  const out = compilePipeline(tree);
  const html = toHtml(out as never);
  assert.match(html, /id="usage"/);
  assert.doesNotMatch(html, /user-content-usage/);
});

test("a raw HTML id alongside a trusted heading id: only the raw one is prefixed", () => {
  const heading: HastNode = {
    type: "element",
    tagName: "h2",
    properties: { id: "usage" },
    children: [{ type: "text", value: "Usage" }],
  };
  const tree: HastNode = {
    type: "root",
    children: [heading, { type: "raw", value: '<div id="location">x</div>' }],
  };
  const out = compilePipeline(tree);
  const html = toHtml(out as never);
  assert.match(html, /id="usage"/);
  assert.match(html, /id="user-content-location"/);
  assert.doesNotMatch(html, /id="location"/);
});

test("attacker HTML cannot forge the trusted-id stash to smuggle a bare id back", () => {
  // If a raw-HTML author names their own attribute `data-coder-trusted-id`,
  // it must not be resolved back to a bare `id` — it carries no valid token.
  const tree: HastNode = {
    type: "root",
    children: [{ type: "raw", value: '<div data-coder-trusted-id="evil:location">x</div>' }],
  };
  const out = compilePipeline(tree);
  const html = toHtml(out as never);
  assert.doesNotMatch(html, /id="location"/);
  assert.doesNotMatch(html, /data-coder-trusted-id/);
});

test("restore throws instead of silently discarding stashes when no token was recorded", () => {
  // A missing token means rehypeProtectTrustedIds never ran for this compile
  // (a wiring bug — the two plugins are exported separately, so a downstream
  // source.config.ts can register one without the other or in the wrong
  // order) — indistinguishable, from inside restore, from "every remaining
  // stash is legitimate and about to be silently erased". Throw rather than
  // erase every heading/footnote id in the document with no indication why.
  const tree: HastNode = {
    type: "root",
    children: [
      {
        type: "element",
        tagName: "h2",
        properties: { dataCoderTrustedId: "some-token:usage" },
        children: [],
      },
    ],
  };
  assert.throws(() => rehypeRestoreTrustedIds()(tree, { data: {} }), /rehypeProtectTrustedIds/);
});

test("does not mutate the shared defaultSchema", () => {
  assert.ok(coderSanitizeSchema.tagNames?.includes("video"), "schema adds video");
  assert.ok(!defaultSchema.tagNames?.includes("video"), "default is left without video");
  assert.deepEqual(coderSanitizeSchema.ancestors?.caption, ["table"], "schema scopes caption");
  assert.ok(!defaultSchema.ancestors?.caption, "default is left without caption");
});

// --- MDX passthrough ------------------------------------------------------
// The tabs/accordion/callout remark plugins emit mdxJsxFlowElement nodes and
// Fumadocs injects mdxjsEsm; rehype-raw passes them through. hast-util-sanitize
// would drop them, so the plugin must preserve them while still sanitizing the
// raw-HTML elements nested inside them.

const el = (tagName: string, children: HastNode[] = []): HastNode => ({
  type: "element",
  tagName,
  properties: {},
  children,
});
const text = (value: string): HastNode => ({ type: "text", value });

function collectTags(node: HastNode, acc: string[] = []): string[] {
  if (node.type === "element" && typeof node.tagName === "string") acc.push(node.tagName);
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectTags(child, acc);
  }
  return acc;
}

function collectTypes(node: HastNode, acc: string[] = []): string[] {
  if (typeof node.type === "string") acc.push(node.type);
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectTypes(child, acc);
  }
  return acc;
}

test("preserves MDX components while sanitizing raw HTML nested inside them", () => {
  const tabsAttributes = [{ type: "mdxJsxAttribute", name: "items", value: "UI" }];
  const tree: HastNode = {
    type: "root",
    children: [
      {
        type: "mdxjsEsm",
        value: "export const toc = []",
        children: [],
      },
      {
        type: "mdxJsxFlowElement",
        name: "Tabs",
        attributes: tabsAttributes,
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "Tab",
            attributes: [{ type: "mdxJsxAttribute", name: "value", value: "UI" }],
            children: [
              el("table", [el("tr", [el("td", [text("cell")])])]),
              el("script", [text("alert(1)")]),
            ],
          },
        ],
      },
      el("script", [text("top()")]),
    ],
  };

  rehypeSanitizeCoderDocs()(tree);

  // The top-level <script> is gone; the ESM node and the Tabs tree remain.
  const topTypes = (tree.children ?? []).map((n) => n.type);
  assert.deepEqual(topTypes, ["mdxjsEsm", "mdxJsxFlowElement"]);

  const tabs = tree.children?.[1] as HastNode;
  assert.equal(tabs.name, "Tabs");
  // Trusted MDX attributes are untouched.
  assert.deepEqual(tabs.attributes, tabsAttributes);

  // Inside the Tab, the table survives and the nested <script> is stripped.
  const tags = collectTags(tree);
  assert.ok(tags.includes("table"), "table preserved inside the Tab");
  assert.ok(tags.includes("td"), "table cell preserved");
  assert.ok(!tags.includes("script"), "no <script> survives anywhere in the tree");
});

test("preserves an MDX node nested inside a plain hast element", () => {
  // rehype-raw's stitch() re-nests passthrough nodes under reparsed elements,
  // and the callout/accordion plugins recurse into lists and raw wrappers — so
  // an mdxJsxFlowElement child of a plain li/div is a normal tree shape, not an
  // edge case. It must survive with its wrapper intact.
  const tree: HastNode = {
    type: "root",
    children: [
      el("ul", [
        el("li", [
          text("item"),
          {
            type: "mdxJsxFlowElement",
            name: "Callout",
            attributes: [{ type: "mdxJsxAttribute", name: "type", value: "info" }],
            children: [el("p", [text("inside a list")])],
          },
        ]),
      ]),
    ],
  };

  rehypeSanitizeCoderDocs()(tree);

  const li = (tree.children?.[0] as HastNode | undefined)?.children?.[0] as HastNode;
  const callout = li.children?.find((n) => n.type === "mdxJsxFlowElement") as HastNode;
  assert.ok(callout, "Callout survives inside the list item");
  assert.equal(callout.name, "Callout");
  assert.match(JSON.stringify(callout.children), /inside a list/);
});

test("keeps ancestor context across an MDX boundary: a row inside a Gate inside a table", () => {
  // MDX children must not be sanitized as a detached fragment: a tr/td whose
  // table ancestor sits OUTSIDE the Gate would lose its ancestry and get
  // unwrapped to text that foster-parents outside the table.
  const gate: HastNode = {
    type: "mdxJsxFlowElement",
    name: "Gate",
    attributes: [{ type: "mdxJsxAttribute", name: "cond", value: "premium" }],
    children: [el("tr", [el("td", [text("premium cell")])])],
  };
  const tree: HastNode = {
    type: "root",
    children: [el("table", [el("tbody", [el("tr", [el("td", [text("always")])]), gate])])],
  };

  rehypeSanitizeCoderDocs()(tree);

  const restored = JSON.stringify(tree);
  assert.match(restored, /"Gate"/);
  assert.match(restored, /premium cell/);
  // The row survives as elements inside the Gate, not as unwrapped text.
  const gateTags = collectTags(gate);
  assert.deepEqual(gateTags, ["tr", "td"]);
});

test("keeps ancestor context: a table nested under a wrapper keeps its cells", () => {
  const tree: HastNode = {
    type: "root",
    children: [el("div", [el("table", [el("tbody", [el("tr", [el("td", [text("cell")])])])])])],
  };
  rehypeSanitizeCoderDocs()(tree);
  assert.match(JSON.stringify(tree), /"td"/);
  assert.match(JSON.stringify(tree), /cell/);
});

test("attacker HTML cannot forge a passthrough marker", () => {
  // The marker tag + slot attribute are internal to the plugin; raw HTML using
  // them must be deleted, not resolved against the stash (which could duplicate
  // or reorder trusted MDX content).
  const tree = raw({
    type: "root",
    children: [
      {
        type: "raw",
        value: '<mdx-passthrough-marker data-mdx-slot="0:0"></mdx-passthrough-marker><p>ok</p>',
      },
    ],
  }) as unknown as HastNode;
  // A real MDX node in the same tree gives the stash a slot 0 to steal.
  tree.children = [
    { type: "mdxJsxFlowElement", name: "Callout", attributes: [], children: [] },
    ...(tree.children ?? []),
  ];
  rehypeSanitizeCoderDocs()(tree);
  const html = toHtml({
    type: "root",
    children: tree.children?.filter((n) => n.type === "element") ?? [],
  } as never);
  assert.doesNotMatch(html, /mdx-passthrough-marker/);
  assert.match(html, /<p>ok<\/p>/);
  // Exactly one Callout: the real one, never a duplicate resolved from the forgery.
  assert.equal(tree.children?.filter((n) => n.name === "Callout").length, 1);
});

test("sanitizes attacker attributes on raw HTML nested in a Callout", () => {
  const tree: HastNode = {
    type: "root",
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "Callout",
        attributes: [{ type: "mdxJsxAttribute", name: "type", value: "info" }],
        children: [
          {
            type: "element",
            tagName: "img",
            properties: { src: "/a.png", onError: "alert(1)" },
            children: [],
          },
        ],
      },
    ],
  };

  rehypeSanitizeCoderDocs()(tree);

  const callout = tree.children?.[0] as HastNode;
  assert.equal(callout.name, "Callout");
  const img = callout.children?.[0] as HastNode;
  assert.equal(img.tagName, "img");
  assert.equal((img.properties as Record<string, unknown>).src, "/a.png");
  assert.equal((img.properties as Record<string, unknown>).onError, undefined);
});

// --- The precondition the passthrough list rests on ------------------------

test("corpus raw HTML cannot become any node type the sanitizer waves through", () => {
  // The module's PRECONDITION is the reason `MDX_PASSTHROUGH_TYPES` is safe to
  // skip the schema at all: in `.md` mode, HTML reparsed by `rehype-raw` can
  // only ever become plain element/text/comment nodes, so a node carrying one
  // of those five types must have come from our own remark plugins. Every
  // other test here trusts that claim; this one checks it, against input
  // written specifically to manufacture each type by name — a tag named after
  // the node type, MDX expression and component syntax, an ESM statement, and
  // the plugin's own marker element.
  //
  // If this ever fails, the passthrough allowlist is handing attacker-authored
  // nodes straight past the schema and nothing downstream will notice.
  const hostile = [
    "<mdxjsEsm>export const toc = []</mdxjsEsm>",
    "<mdxFlowExpression>{alert(1)}</mdxFlowExpression>",
    "<mdxTextExpression>{alert(1)}</mdxTextExpression>",
    "<mdxJsxFlowElement>x</mdxJsxFlowElement>",
    "<mdxJsxTextElement>x</mdxJsxTextElement>",
    '<mdx-passthrough-marker data-mdx-slot="0:0"></mdx-passthrough-marker>',
    "export const toc = [{ depth: 1 }]",
    "{alert(1)}",
    "<div>{alert(1)}</div>",
    '<Tabs items="UI" onClick="alert(1)">x</Tabs>',
    "<script>export const toc = []</script>",
  ].join("\n");

  const reparsed = raw({
    type: "root",
    children: [{ type: "raw", value: hostile }],
  }) as unknown as HastNode;

  // Before sanitizing: whatever `rehype-raw` made of that input, none of it
  // may be a passthrough type. Checking pre-sanitize is the stricter
  // assertion — post-sanitize the marker walk has already run.
  const produced = new Set(collectTypes(reparsed));
  for (const passthrough of MDX_PASSTHROUGH_TYPES) {
    assert.equal(
      produced.has(passthrough),
      false,
      `rehype-raw produced a ${passthrough} node from corpus HTML, so the passthrough allowlist no longer describes only engine output`,
    );
  }
  assert.deepEqual([...produced].toSorted(), ["element", "root", "text"]);

  // And the payloads themselves are gone or inert after the pass.
  rehypeSanitizeCoderDocs()(reparsed);
  const html = toHtml(reparsed as never);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /onclick/i);
  assert.doesNotMatch(html, /mdx-passthrough-marker/);
});

// --- One pair of tests per passthrough type --------------------------------
// `MDX_PASSTHROUGH_TYPES` lists five mdast/hast node kinds that only ever
// originate from this codebase's own remark/MDX pipeline (mdxjsEsm and
// mdxJsxFlowElement are exercised above through realistic Tabs/Callout
// trees). For each type: (a) an engine-generated node of that exact `type`
// survives the sanitize pass verbatim, and (b) a corpus-authored raw-HTML
// lookalike — a node `rehype-raw` could actually produce from `.md` source,
// carrying a classic dangerous attribute — is never treated as that
// passthrough type and gets sanitized like any other raw element. Per the
// module's PRECONDITION comment, raw HTML reparsed by `rehype-raw` can only
// ever become plain `element`/`text`/`comment` nodes, never a real mdast/mdx
// node `type` — pinned directly by the test above; the lookalike cases here
// are what an attacker gets by naming a tag or attribute after the construct,
// not by forging the node's `type`.
//
// The (b) halves for `<script>`, `onclick`, and `javascript:` overlap the
// schema tests near the top of this file on purpose: they assert the same
// outcome reached through the construct each passthrough type describes, so a
// future change that special-cased one of those constructs would fail here
// even if the generic tests still passed.

test("mdxjsEsm: an engine-generated ESM node survives with its value untouched", () => {
  const esm: HastNode = {
    type: "mdxjsEsm",
    value: "export const toc = []",
    children: [],
  } as HastNode;
  const tree: HastNode = { type: "root", children: [esm] };
  rehypeSanitizeCoderDocs()(tree);
  assert.deepEqual(tree.children, [esm]);
});

test("mdxjsEsm: a raw HTML lookalike (a <script> tag) never passes through as ESM", () => {
  // The closest thing raw HTML has to "top-level injected script" is a literal
  // <script> element; it must be stripped like any other raw <script>, not
  // preserved the way a real mdxjsEsm node is.
  const out = sanitizeHtml("<script>export const toc = []</script>");
  assert.doesNotMatch(out, /<script/i);
  assert.doesNotMatch(out, /toc/);
});

test("mdxFlowExpression: an engine-generated flow expression survives verbatim", () => {
  const expr: HastNode = {
    type: "mdxFlowExpression",
    value: "trustedHelper()",
    children: [],
  } as HastNode;
  const tree: HastNode = { type: "root", children: [expr] };
  rehypeSanitizeCoderDocs()(tree);
  assert.deepEqual(tree.children, [expr]);
});

test("mdxFlowExpression: a raw HTML lookalike carrying onclick is sanitized, not passed through", () => {
  // An author cannot write a real {expression} in .md source; the nearest
  // raw-HTML lookalike is a block element wrapping braces with a dangerous
  // attribute. It must come out as a plain, attribute-stripped element.
  const out = sanitizeHtml('<div onclick="alert(1)">{trustedHelper()}</div>');
  assert.doesNotMatch(out, /onclick/i);
  assert.match(out, /\{trustedHelper\(\)\}/);
});

test("mdxTextExpression: an engine-generated text expression survives verbatim", () => {
  const expr: HastNode = {
    type: "mdxTextExpression",
    value: "trustedVar",
    children: [],
  } as HastNode;
  const tree: HastNode = {
    type: "root",
    children: [el("p", [text("value: "), expr])],
  };
  rehypeSanitizeCoderDocs()(tree);
  const p = tree.children?.[0] as HastNode;
  assert.deepEqual(p.children?.[1], expr);
});

test("mdxTextExpression: a raw HTML lookalike carrying a javascript: href is sanitized", () => {
  // The inline-text equivalent of a lookalike: a raw <a> whose visible text
  // mimics an interpolated value but whose href is a real attack vector.
  const out = sanitizeHtml('<a href="javascript:alert(1)">{trustedVar}</a>');
  assert.doesNotMatch(out, /javascript:/i);
  assert.match(out, /\{trustedVar\}/);
});

test("mdxJsxFlowElement: a raw HTML lookalike of an unknown component tag is unwrapped, not preserved", () => {
  // An attacker cannot author a real <Tabs> component from .md, but can write
  // raw HTML that happens to share a component's tag name in lowercase form
  // (how parse5 would read unknown custom-element-like tags). `tabs` is not
  // in the schema's tagNames, so hast-util-sanitize unwraps the element
  // entirely — attributes disappear along with it, not because they were
  // individually filtered. Assert that unwrapping directly (byte-identical
  // to the same markup with no attributes at all), so a regression that
  // stopped filtering attributes on an *allowed* element would not read as
  // passing here.
  const out = sanitizeHtml('<tabs onclick="alert(1)" style="display:none">x</tabs>');
  assert.equal(out, "x");
});

test("mdxJsxFlowElement: a raw HTML lookalike of an allowed element strips its dangerous attribute but keeps the element", () => {
  // The real attribute-filtering path this construct is meant to guard:
  // a raw element the schema DOES allow (div), shaped like the flow-element
  // output, with an attacker-controlled attribute.
  const out = sanitizeHtml('<div onclick="alert(1)">x</div>');
  assert.doesNotMatch(out, /onclick/i);
  assert.match(out, /<div>x<\/div>/);
});

test("mdxJsxTextElement: an engine-generated inline JSX element survives with its attributes untouched", () => {
  const varEl: HastNode = {
    type: "mdxJsxTextElement",
    name: "Var",
    attributes: [{ type: "mdxJsxAttribute", name: "name", value: "access_url" }],
    children: [],
  } as HastNode;
  const tree: HastNode = { type: "root", children: [el("p", [text("URL: "), varEl])] };
  rehypeSanitizeCoderDocs()(tree);
  const p = tree.children?.[0] as HastNode;
  assert.deepEqual(p.children?.[1], varEl);
});

test("mdxJsxTextElement: a raw HTML lookalike inline tag with a dangerous attribute is sanitized", () => {
  // The inline equivalent of the Flow-element lookalike above: a raw <span>
  // (the one tag the schema allows data-var on) styled to look like the
  // engine's inline <Var> component but carrying an attacker attribute.
  const out = sanitizeHtml('<span onclick="alert(1)" data-var="access_url">x</span>');
  assert.doesNotMatch(out, /onclick/i);
  assert.match(out, /data-var="access_url"/);
});

test("an MDX component's own `id`-named JSX attribute is untouched by clobber protection", () => {
  // `mdxJsxFlowElement.attributes` is a different shape from a hast element's
  // `properties` (it's the component's JSX props, not DOM attributes); an
  // attribute literally named "id" here must not be treated as a clobberable
  // DOM id, since the whole node is masked out of the sanitize pass and
  // restored verbatim.
  const idAttribute = { type: "mdxJsxAttribute", name: "id", value: "engine-assigned" };
  const tree: HastNode = {
    type: "root",
    children: [
      { type: "mdxJsxFlowElement", name: "Card", attributes: [idAttribute], children: [] },
    ],
  };

  rehypeSanitizeCoderDocs()(tree);

  const card = tree.children?.[0] as HastNode;
  assert.deepEqual(card.attributes, [idAttribute]);
});
