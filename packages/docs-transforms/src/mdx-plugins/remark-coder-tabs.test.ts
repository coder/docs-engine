import assert from "node:assert/strict";
import { test } from "node:test";

import type { MdastNode } from "./mdast.js";
import {
  canonicalOS,
  divDelta,
  groupIdFor,
  remarkCoderTabs,
  splitAtClosingDiv,
  splitOSLabel,
} from "./remark-coder-tabs.js";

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

test("groupIdFor is order-independent, slugified, and namespaced", () => {
  assert.equal(groupIdFor(["UI", "CLI"]), "coder-docs-tab:cli-ui");
  assert.equal(groupIdFor(["CLI", "UI"]), "coder-docs-tab:cli-ui");
  assert.equal(groupIdFor(["Docker", "Kubernetes"]), "coder-docs-tab:docker-kubernetes");
  // Content-derived labels choose a localStorage key on the docs origin; the
  // namespace keeps them from clobbering another consumer's key — next-themes'
  // `theme`, or the bare `os` key reserved for OSTab's group.
  assert.notEqual(groupIdFor(["Theme"]), "theme");
  assert.notEqual(groupIdFor(["OS"]), "os");
});

test("divDelta counts net <div> nesting from a raw html node", () => {
  assert.equal(divDelta('<div class="tabs">'), 1);
  assert.equal(divDelta("</div>"), -1);
  assert.equal(divDelta("<div><div>"), 2);
  assert.equal(divDelta("</div></div>"), -2);
  assert.equal(divDelta("<div></div>"), 0);
  assert.equal(divDelta("plain text"), 0);
});

test("divDelta ignores div tags inside comments and quoted attribute values", () => {
  assert.equal(divDelta("<!-- </div> -->"), 0);
  assert.equal(divDelta("<!-- <div> -->"), 0);
  assert.equal(divDelta('<img alt="</div>" src="x.png">'), 0);
  assert.equal(divDelta("<div title='</div>'>"), 1);
  assert.equal(divDelta('<div data-x="<div><div>"></div>'), 0);
  // An unterminated comment or tag poisons the delta FAIL-CLOSED: Infinity can
  // never be balanced by later closes, so the enclosing block stays unclosed
  // and the caller leaves the marker un-rewritten. (Truncating to 0 fails open
  // — depth left too low closes the block early at an unrelated </div>. A
  // finite +1 also fails open when a later node holds more closes than the
  // inflation covers.)
  assert.equal(divDelta("<!-- open comment <div>"), Number.POSITIVE_INFINITY);
  assert.equal(divDelta('<div class="unterminated'), Number.POSITIVE_INFINITY);
  // A quote outside attribute-value position is unquoted-value text (parse5
  // ends this tag at the `>`), not the start of a quoted value.
  assert.equal(divDelta("<div class=it's>"), 1);
  assert.equal(divDelta("<div class=it's></div>"), 0);
  // `<!-->` and `<!--->` are complete empty comments per the HTML spec, not
  // unterminated ones.
  assert.equal(divDelta("<!--><div>"), 1);
  assert.equal(divDelta("<!---></div>"), -1);
});

test("divDelta treats raw-text element content as opaque text", () => {
  // The HTML tokenizer emits the content of these elements as text, so a
  // literal `</div>` inside one never closes anything.
  assert.equal(divDelta("<style>/* </div> */</style>"), 0);
  assert.equal(divDelta("<script>if (a </div> b) {}</script>"), 0);
  assert.equal(divDelta("<textarea></div></textarea>"), 0);
  assert.equal(divDelta("<title></div></title>"), 0);
  assert.equal(divDelta("<xmp></div></xmp>"), 0);
  assert.equal(divDelta("<iframe></div></iframe>"), 0);
  // With the pipeline's `scriptingEnabled: false` (rehype-raw), parse5 still
  // treats noembed/noframes content as raw text unconditionally.
  assert.equal(divDelta("<noembed></div></noembed>"), 0);
  assert.equal(divDelta("<noframes></div></noframes>"), 0);
  // …but noscript content IS parsed as markup with scripting off, so a </div>
  // inside it really closes and must count.
  assert.equal(divDelta("<noscript></div></noscript>"), -1);
  // `<plaintext>` is raw text to EOF — no end tag exists, so the enclosing div
  // can never close again; the scan poisons the delta.
  assert.equal(divDelta("<plaintext></div></plaintext>"), Number.POSITIVE_INFINITY);
  // Case-insensitive, on both the element and its end tag.
  assert.equal(divDelta("<STYLE></div></STYLE>"), 0);
  // Scanning resumes after the matching end tag.
  assert.equal(divDelta("<style></div></style><div>"), 1);
  assert.equal(divDelta("<div><style></div></style></div>"), 0);
  // An end tag of a DIFFERENT raw-text element does not leave the state.
  assert.equal(divDelta("<style></script></div></style>"), 0);
  // An unterminated raw-text element fails closed: without this, a later
  // </div> (raw text to the browser) would be counted as a phantom close.
  assert.equal(divDelta("<style>unterminated"), Number.POSITIVE_INFINITY);
  assert.equal(divDelta("<style>unterminated</div>"), Number.POSITIVE_INFINITY);
  // `pre` content is parsed as markup, so its tags still count.
  assert.equal(divDelta("<pre></div></pre>"), -1);
});

test("divDelta ignores div tags inside bogus comments (CommonMark HTML blocks 3-5)", () => {
  // A spec parser treats `<?`, `<!x`, and `<![CDATA[` (outside foreign
  // content) as bogus comments consumed through the first `>`, swallowing any
  // literal `</div>` inside — so counting one would be a phantom close.
  assert.equal(divDelta("<![CDATA[ </div> ]]>"), 0);
  assert.equal(divDelta("<? </div> ?>"), 0);
  assert.equal(divDelta("<!x </div> >"), 0);
  // `</` followed by anything but a tag name is a bogus comment too.
  assert.equal(divDelta("</ </div> >"), 0);
  // The scan resumes after the construct's terminating `>`.
  assert.equal(divDelta("<!doctype html>\n</div>"), -1);
  assert.equal(divDelta("<? pi ?>\n<div>"), 1);
  // A bogus comment with no `>` at all fails closed: the poisoned delta can
  // never be balanced, so the enclosing block can never be closed.
  assert.equal(divDelta("<div> <? swallows the rest </div"), Number.POSITIVE_INFINITY);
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

test("splitAtClosingDiv cuts at the </div> that closes the block and drops it", () => {
  // Depth 1 entering: the sole </div> closes the block; content before it stays.
  assert.deepEqual(splitAtClosingDiv("<table></table>\n</div>", 1), {
    before: "<table></table>\n",
    after: "",
    closed: true,
  });
  // Content after the closing </div> is returned as a trailing sibling.
  assert.deepEqual(splitAtClosingDiv("</div>after", 1), {
    before: "",
    after: "after",
    closed: true,
  });
  // Depth 2 entering: the first </div> only drops to 1; the second one closes it.
  assert.deepEqual(splitAtClosingDiv("</div></div>", 2), {
    before: "</div>",
    after: "",
    closed: true,
  });
  // No balancing tag in this value: everything stays and `closed` is false.
  assert.deepEqual(splitAtClosingDiv("<div>only opens", 1), {
    before: "<div>only opens",
    after: "",
    closed: false,
  });
});

test("splitAtClosingDiv never closes at a </div> inside a comment or attribute", () => {
  // A phantom close would end a tabs (or Gate) block early and emit the rest
  // as siblings outside the block.
  assert.deepEqual(splitAtClosingDiv("<!-- </div> -->still inside", 1), {
    before: "<!-- </div> -->still inside",
    after: "",
    closed: false,
  });
  assert.deepEqual(splitAtClosingDiv('<img alt="</div>">still inside\n</div>tail', 1), {
    before: '<img alt="</div>">still inside\n',
    after: "tail",
    closed: true,
  });
});

test("splitAtClosingDiv never closes at a </div> inside a bogus comment", () => {
  for (const value of ["<![CDATA[ </div> ]]>", "<? </div> ?>", "<!x </div> >", "</ </div> >"]) {
    assert.deepEqual(
      splitAtClosingDiv(value, 1),
      { before: value, after: "", closed: false },
      `phantom close in ${JSON.stringify(value)}`,
    );
  }
  // The real close after the construct still binds.
  assert.deepEqual(splitAtClosingDiv("<? pi ?>inside\n</div>tail", 1), {
    before: "<? pi ?>inside\n",
    after: "tail",
    closed: true,
  });
});

test("splitAtClosingDiv never closes at a </div> inside raw-text content or after a bail", () => {
  // Raw-text element content is text to the HTML parser, not markup.
  assert.deepEqual(splitAtClosingDiv("<style>/* </div> */</style>still inside", 1), {
    before: "<style>/* </div> */</style>still inside",
    after: "",
    closed: false,
  });
  // Unterminated markup poisons the scan, so a later real </div> in the same
  // value can no longer close the block (fail closed).
  assert.deepEqual(splitAtClosingDiv('<div class="unterminated\n</div>', 1), {
    before: '<div class="unterminated\n</div>',
    after: "",
    closed: false,
  });
  // The poison also covers a balancing close scanned BEFORE the bad region:
  // any malformed markup in the value means the block never closes here, in
  // agreement with divDelta's Infinity.
  assert.deepEqual(splitAtClosingDiv('</div>tail <div class="unterminated', 1), {
    before: '</div>tail <div class="unterminated',
    after: "",
    closed: false,
  });
  // The real close after a terminated raw-text element still binds.
  assert.deepEqual(splitAtClosingDiv("<style>a</style>inside\n</div>tail", 1), {
    before: "<style>a</style>inside\n",
    after: "tail",
    closed: true,
  });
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
