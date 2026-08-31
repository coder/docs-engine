import assert from "node:assert/strict";
import test from "node:test";
import { raw } from "hast-util-raw";
import { toHtml } from "hast-util-to-html";
import { defaultSchema } from "hast-util-sanitize";
import { coderSanitizeSchema, rehypeSanitizeCoderDocs } from "./rehype-sanitize-coder-docs";
import type { HastNode } from "./rehype-step-toc-numbers";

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

test("drops class and namespaces id (GitHub-restrictive default)", () => {
  const out = sanitizeHtml('<div class="tabs" id="foo">x</div>');
  assert.doesNotMatch(out, /class=/i);
  assert.doesNotMatch(out, /id="foo"/);
  assert.match(out, /user-content-foo/);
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

test("keeps <video> and its controls (allowed for docs screencasts)", () => {
  const out = sanitizeHtml('<video src="/demo.mp4" controls width="640"></video>');
  assert.match(out, /<video/i);
  assert.match(out, /src="\/demo\.mp4"/);
  assert.match(out, /controls/i);
  assert.match(out, /width="640"/);
});

test("blocks a javascript: source on an allowed <video>", () => {
  const out = sanitizeHtml('<video src="javascript:alert(1)" controls></video>');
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

test("preserves data-fd-step so the numbered-steps TOC keeps its numbers", () => {
  const out = sanitizeHtml('<h2 data-fd-step="3">Title</h2>');
  assert.match(out, /data-fd-step="3"/);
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
