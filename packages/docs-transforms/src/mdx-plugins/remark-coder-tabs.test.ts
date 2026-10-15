import assert from "node:assert/strict";
import { test } from "node:test";

import type { MdastNode } from "./mdast.js";
import { canonicalOS, groupIdFor, remarkCoderTabs, splitOSLabel } from "./remark-coder-tabs.js";

test("canonicalOS normalizes known spellings and rejects the rest", () => {
  assert.equal(canonicalOS("linux"), "Linux");
  assert.equal(canonicalOS("  macOS  "), "macOS");
  assert.equal(canonicalOS("OSX"), "macOS");
  assert.equal(canonicalOS("darwin"), "macOS");
  assert.equal(canonicalOS("win"), "Windows");
  assert.equal(canonicalOS("Debian"), null);
});

test("splitOSLabel splits OS-only labels (and dedupes), else returns null", () => {
  assert.deepEqual(splitOSLabel("Linux/macOS"), ["Linux", "macOS"]);
  assert.deepEqual(splitOSLabel("macOS, Windows"), ["macOS", "Windows"]);
  assert.deepEqual(splitOSLabel("Linux & Windows"), ["Linux", "Windows"]);
  assert.deepEqual(splitOSLabel("macOS and Linux"), ["macOS", "Linux"]);
  // mac, osx and darwin all canonicalize to macOS, so the result is deduped.
  assert.deepEqual(splitOSLabel("mac/osx/darwin"), ["macOS"]);
  assert.equal(splitOSLabel("Debian, Ubuntu"), null);
  assert.equal(splitOSLabel("UI"), null);
  assert.equal(splitOSLabel(""), null);
});

test("splitOSLabel and groupIdFor stay linear on pathological labels", () => {
  const start = performance.now();
  splitOSLabel(`Linux${" ".repeat(50_000)}x`);
  groupIdFor([`a${"-".repeat(50_000)}a`, `${"!".repeat(50_000)}b`]);
  assert.ok(performance.now() - start < 500);
});

test("groupIdFor is order-independent, slugified, and namespaced", () => {
  assert.equal(groupIdFor(["UI", "CLI"]), "coder-docs-tab:cli-ui");
  assert.equal(groupIdFor(["CLI", "UI"]), "coder-docs-tab:cli-ui");
  assert.equal(groupIdFor(["-Web UI-"]), "coder-docs-tab:web-ui");
  assert.equal(groupIdFor(["Docker", "Kubernetes"]), "coder-docs-tab:docker-kubernetes");
  // Content-derived labels choose a localStorage key on the docs origin; the
  // namespace keeps them from clobbering another consumer's key — next-themes'
  // `theme`, or the bare `os` key reserved for OSTab's group.
  assert.notEqual(groupIdFor(["Theme"]), "theme");
  assert.notEqual(groupIdFor(["OS"]), "os");
});

const html = (value: string): MdastNode => ({ type: "html", value });
const heading = (depth: number, value: string): MdastNode => ({
  type: "heading",
  depth,
  children: [{ type: "text", value }],
});
const para = (value: string): MdastNode => ({
  type: "paragraph",
  children: [{ type: "text", value }],
});
const kids = (n: MdastNode | undefined): MdastNode[] => (n?.children ?? []) as MdastNode[];
const attrs = (n: MdastNode | undefined): MdastNode[] => (n?.attributes as MdastNode[]) ?? [];
// Index a node's children (or attributes) and assert the entry exists, so the
// tests read one node under noUncheckedIndexedAccess without a cast per access.
const at = (n: MdastNode | undefined, i = 0): MdastNode => {
  const child = kids(n)[i];
  assert(child);
  return child;
};
const attrAt = (n: MdastNode | undefined, i = 0): MdastNode => {
  const attr = attrs(n)[i];
  assert(attr);
  return attr;
};

function run(children: MdastNode[]): MdastNode {
  const tree: MdastNode = { type: "root", children };
  remarkCoderTabs()(tree);
  return tree;
}

test("a non-OS tab set becomes <Tabs> with items, groupId and persist", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "UI"),
    para("ui"),
    heading(3, "CLI"),
    para("cli"),
    html("</div>"),
  ]);
  assert.equal(kids(tree).length, 1);
  const tabs = at(tree);
  assert.equal(tabs.type, "mdxJsxFlowElement");
  assert.equal(tabs.name, "Tabs");
  assert.deepEqual(
    attrs(tabs).map((a) => a.name),
    ["items", "groupId", "persist"],
  );
  assert.deepEqual(
    kids(tabs).map((tab) => attrAt(tab).value),
    ["UI", "CLI"],
  );
});

test("an all-OS tab set becomes <OSTab> with only an items attribute", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "Linux"),
    para("linux"),
    heading(3, "macOS"),
    para("mac"),
    heading(3, "Windows"),
    para("win"),
    html("</div>"),
  ]);
  const set = at(tree);
  assert.equal(set.name, "OSTab");
  assert.deepEqual(
    attrs(set).map((a) => a.name),
    ["items"],
  );
  assert.equal(kids(set).length, 3);
});

test("a bundled OS heading expands into one tab per OS", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "Linux/macOS"),
    para("shared"),
    html("</div>"),
  ]);
  const set = at(tree);
  assert.equal(set.name, "OSTab");
  assert.deepEqual(
    kids(set).map((tab) => attrAt(tab).value),
    ["Linux", "macOS"],
  );
});

test("solo OS alias headings emit under canonical names", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "OSX"),
    para("mac"),
    heading(3, "Windows"),
    para("win"),
    html("</div>"),
  ]);
  const set = at(tree);
  assert.equal(set.name, "OSTab");
  const itemsAttr = attrAt(set) as unknown as {
    value: {
      data: {
        estree: {
          body: Array<{ expression: { elements: Array<{ value: string }> } }>;
        };
      };
    };
  };
  const body0 = itemsAttr.value.data.estree.body[0];
  assert(body0);
  const items = body0.expression.elements.map((e) => e.value);
  assert.deepEqual(items, ["macOS", "Windows"]);
  assert.deepEqual(
    kids(set).map((tab) => attrAt(tab).value),
    ["macOS", "Windows"],
  );
});

test("structuredClone isolates duplicated content across expanded OS tabs", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "Linux/macOS"),
    html('<div class="tabs">'),
    heading(4, "Sub1"),
    para("sub1"),
    heading(4, "Sub2"),
    para("sub2"),
    html("</div>"),
    html("</div>"),
  ]);
  const set = at(tree);
  assert.equal(set.name, "OSTab");
  const linuxTab = at(set, 0);
  const macTab = at(set, 1);
  assert.equal(attrAt(linuxTab).value, "Linux");
  assert.equal(attrAt(macTab).value, "macOS");
  assert.notStrictEqual(linuxTab.children, macTab.children);
  const lenBefore = (macTab.children as MdastNode[]).length;
  const sentinel: MdastNode = { type: "text", value: "SENTINEL" };
  (linuxTab.children as MdastNode[]).push(sentinel);
  assert.equal((macTab.children as MdastNode[]).length, lenBefore);
});

test("an unclosed tabs block is left untouched", () => {
  const tree = run([html('<div class="tabs">'), heading(3, "UI"), para("ui")]);
  assert.equal(at(tree).type, "html");
  assert.equal(kids(tree).length, 3);
});

test("nested tabs are converted before the outer split", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "Linux"),
    html('<div class="tabs">'),
    heading(4, "Debian"),
    para("deb"),
    heading(4, "Ubuntu"),
    para("ubuntu"),
    html("</div>"),
    heading(3, "Windows"),
    para("win"),
    html("</div>"),
  ]);
  const outer = at(tree);
  assert.equal(outer.name, "OSTab");
  assert.deepEqual(
    kids(outer).map((tab) => attrAt(tab).value),
    ["Linux", "Windows"],
  );
  const linuxTab = at(outer, 0);
  const nested = kids(linuxTab).find((n) => n.type === "mdxJsxFlowElement");
  assert.ok(nested, "expected a nested tabs element inside the Linux tab");
  assert.equal(nested.name, "Tabs");
  assert.deepEqual(
    kids(nested).map((tab) => attrAt(tab).value),
    ["Debian", "Ubuntu"],
  );
});

test("an image-only heading uses the image alt text as the tab label", () => {
  // `### ![Docker](…)` flattens to no text; `<Tab value="">` crashes the
  // fumadocs-ui prerender, so the label must fall back to the alt text.
  const tree = run([
    html('<div class="tabs">'),
    { type: "heading", depth: 3, children: [{ type: "image", url: "./icon.png", alt: "Docker" }] },
    para("docker body"),
    heading(3, "CLI"),
    para("cli"),
    html("</div>"),
  ]);
  const tabs = at(tree);
  assert.equal(tabs.name, "Tabs");
  assert.deepEqual(
    kids(tabs).map((tab) => attrAt(tab).value),
    ["Docker", "CLI"],
  );
});

test("an image-only heading with no alt text falls back to a positional label", () => {
  const tree = run([
    html('<div class="tabs">'),
    { type: "heading", depth: 3, children: [{ type: "image", url: "./icon.png", alt: "" }] },
    para("body one"),
    heading(3, "CLI"),
    para("cli"),
    html("</div>"),
  ]);
  const tabs = at(tree);
  assert.deepEqual(
    kids(tabs).map((tab) => attrAt(tab).value),
    ["Tab 1", "CLI"],
  );
});

test("content sharing the closing </div> node is preserved, not dropped", () => {
  // No blank line before </div>, so remark groups the table and the close tag
  // into one html node. The table must survive inside the tab.
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "UI"),
    para("intro"),
    html("<table><tr><td>keep me</td></tr></table>\n</div>"),
  ]);
  assert.equal(kids(tree).length, 1);
  const tabs = at(tree);
  assert.equal(tabs.name, "Tabs");
  const ui = at(tabs);
  assert.equal(attrAt(ui).value, "UI");
  const raw = kids(ui).find((n) => n.type === "html");
  assert.ok(raw, "the table sharing the </div> node must survive");
  assert.match(raw.value as string, /keep me/);
  assert.doesNotMatch(raw.value as string, /<\/div>/);
});

test("content sharing the opening tabs node is preserved as a leading sibling", () => {
  const tree = run([
    html('<div class="tabs">leading'),
    heading(3, "UI"),
    para("ui"),
    html("</div>"),
  ]);
  // "leading" precedes the first heading, so it is emitted before the Tabs node.
  assert.equal(kids(tree).length, 2);
  assert.equal(at(tree).type, "html");
  assert.match(at(tree).value as string, /leading/);
  assert.equal(at(tree, 1).name, "Tabs");
});

test("content after the closing </div> is emitted as a following sibling", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "UI"),
    para("ui"),
    html("</div>\n<p>trailing</p>"),
  ]);
  assert.equal(kids(tree).length, 2);
  assert.equal(at(tree).name, "Tabs");
  assert.equal(at(tree, 1).type, "html");
  assert.match(at(tree, 1).value as string, /trailing/);
  assert.doesNotMatch(at(tree, 1).value as string, /<\/div>/);
});

test("an opener node that closes itself does not swallow a later block", () => {
  // `<div class="tabs">x</div>` is self-contained and holds no headings, so it is
  // not a tab set. The balancing `</div>` must not be sought in the block below.
  const tree = run([
    html('<div class="tabs">x</div>'),
    html('<div class="tabs">'),
    heading(3, "UI"),
    para("ui"),
    html("</div>"),
  ]);
  assert.equal(kids(tree).length, 2);
  assert.equal(at(tree).type, "html");
  assert.equal(at(tree, 1).name, "Tabs");
  assert.deepEqual(
    kids(at(tree, 1)).map((tab) => attrAt(tab).value),
    ["UI"],
  );
});

test("one node closing both a nested and an outer block splits at each depth", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(3, "UI"),
    html('<div class="tabs">'),
    heading(4, "Debian"),
    para("deb"),
    heading(4, "Ubuntu"),
    para("ubuntu"),
    html("<p>inner tail</p>\n</div>\n</div>"),
  ]);
  assert.equal(kids(tree).length, 1);
  const outer = at(tree);
  assert.equal(outer.name, "Tabs");
  const ui = at(outer);
  assert.equal(attrAt(ui).value, "UI");
  const nested = kids(ui).find((n) => n.type === "mdxJsxFlowElement");
  assert.ok(nested, "expected a nested tabs element inside the UI tab");
  const ubuntu = at(nested, 1);
  const raw = kids(ubuntu).find((n) => n.type === "html");
  assert.ok(raw, "content before the inner </div> must stay in the inner tab");
  assert.match(raw.value as string, /inner tail/);
  assert.doesNotMatch(raw.value as string, /<\/div>/);
});

test('a <div class="tab"> typo is left alone and warned about with its file and line', (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  // Shape of coder/coder docs/user-guides/workspace-access/remote-desktops.md, where an
  // inner tab set was opened with `class="tab"` and its headings stayed real headings.
  const typo = html('<div class="tab">');
  typo.position = { start: { line: 150, column: 1 }, end: { line: 150, column: 18 } };
  const tree: MdastNode = {
    type: "root",
    children: [
      typo,
      heading(4, "Coder Desktop"),
      para("desktop"),
      heading(4, "CLI"),
      para("cli"),
      html("</div>"),
    ],
  };
  remarkCoderTabs()(tree, { path: "docs/user-guides/workspace-access/remote-desktops.md" });
  assert.equal(at(tree).type, "html");
  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0]?.arguments[0]);
  assert.ok(message.includes("docs/user-guides/workspace-access/remote-desktops.md:150"), message);
  assert.ok(message.includes('class="tabs"'), message);
});

test("only a div whose class list holds `tab` is warned about", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  run([
    html('<div class="tabs">'),
    heading(3, "UI"),
    html("<div class='callout tab'>x</div>"),
    html('<div class="tabular">y</div>'),
    html('<span class="tab">z</span>'),
    html("</div>"),
  ]);
  assert.equal(warn.mock.callCount(), 1);
  assert.ok(String(warn.mock.calls[0]?.arguments[0]).includes("<unknown file>"));
});

const depthsUnder = (node: MdastNode): [string, number][] =>
  kids(node).flatMap((child) =>
    child.type === "heading"
      ? [[String(kids(child)[0]?.value), child.depth ?? 0] as [string, number]]
      : depthsUnder(child),
  );

// Shape of coder/coder docs/admin/templates/creating-templates.md: the `###` label is not
// rendered as a heading, so the tab's `####` would follow the page's `##` directly.
test("headings inside a tab move up one level, because the label above them is not a heading", () => {
  const tree = run([
    heading(2, "From a starter template"),
    html('<div class="tabs">'),
    heading(3, "Template builder"),
    para("builder"),
    heading(4, "Turn off the template builder"),
    heading(5, "Detail"),
    heading(3, "CLI"),
    para("cli"),
    html("</div>"),
  ]);
  assert.deepEqual(depthsUnder(tree), [
    ["From a starter template", 2],
    ["Turn off the template builder", 3],
    ["Detail", 4],
  ]);
});

test("a nested tab set's headings move up once per tab label above them", () => {
  const tree = run([
    heading(2, "Install"),
    html('<div class="tabs">'),
    heading(3, "Linux"),
    html('<div class="tabs">'),
    heading(4, "Ubuntu"),
    heading(5, "Prerequisites"),
    heading(4, "Fedora"),
    para("fedora"),
    html("</div>"),
    heading(4, "Verify"),
    heading(3, "macOS"),
    para("mac"),
    html("</div>"),
  ]);
  assert.deepEqual(depthsUnder(tree), [
    ["Install", 2],
    ["Prerequisites", 3],
    ["Verify", 3],
  ]);
});

test("headings never move above level 2, even under a level-2 tab label", () => {
  const tree = run([
    html('<div class="tabs">'),
    heading(2, "UI"),
    heading(3, "Steps"),
    heading(2, "CLI"),
    heading(4, "Flags"),
    html("</div>"),
  ]);
  assert.deepEqual(depthsUnder(tree), [
    ["Steps", 2],
    ["Flags", 3],
  ]);
  const top = run([
    html('<div class="tabs">'),
    heading(1, "UI"),
    heading(2, "Steps"),
    heading(1, "CLI"),
    para("cli"),
    html("</div>"),
  ]);
  assert.deepEqual(depthsUnder(top), [["Steps", 2]]);
});
