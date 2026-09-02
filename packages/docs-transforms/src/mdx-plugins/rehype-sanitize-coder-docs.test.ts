import assert from "node:assert/strict";
import test from "node:test";
import { raw } from "hast-util-raw";
import { toHtml } from "hast-util-to-html";
import { defaultSchema } from "hast-util-sanitize";
import { coderSanitizeSchema, rehypeSanitizeCoderDocs } from "./rehype-sanitize-coder-docs.js";
import type { HastNode } from "./rehype-step-toc-numbers.js";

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

test("drops class but keeps ids verbatim (clobbering disabled)", () => {
  // Heading ids are assigned by fumadocs at the remark stage and footnote ids
  // arrive pre-namespaced from remark-rehype; GitHub-style user-content-
  // prefixing rewrites both while their #fragment hrefs keep the bare form,
  // breaking every anchor in a static export. See the schema comment.
  const out = sanitizeHtml('<div class="tabs" id="foo">x</div>');
  assert.doesNotMatch(out, /class=/i);
  assert.match(out, /id="foo"/);
  assert.doesNotMatch(out, /user-content-/);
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
  // The gating markers (decision: DOCS-768) must survive sanitize so the theme's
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

test("does not mutate the shared defaultSchema", () => {
  assert.ok(coderSanitizeSchema.tagNames?.includes("video"), "schema adds video");
  assert.ok(!defaultSchema.tagNames?.includes("video"), "default is left without video");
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

  const li = (tree.children?.[0] as HastNode).children?.[0] as HastNode;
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
