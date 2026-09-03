import assert from "node:assert/strict";
import test from "node:test";
import type { StaticDocsRenderContext } from "@coder/docs-config";
import type { MdastNode } from "./mdast.js";
import {
  assertLinkPrefix,
  FEATURE_STAGES_PATH,
  LICENSING_PATH,
  remarkConditionalContent,
} from "./remark-conditional-content.js";

const html = (value: string): MdastNode => ({ type: "html", value });
const text = (value: string): MdastNode => ({ type: "text", value });
const para = (children: MdastNode[]): MdastNode => ({ type: "paragraph", children });

function run(
  children: MdastNode[],
  options: {
    context?: StaticDocsRenderContext;
    frontmatter?: Record<string, unknown>;
    linkPrefix?: string;
  } = {},
): MdastNode[] {
  const tree: MdastNode = { type: "root", children };
  const file = { data: { frontmatter: options.frontmatter ?? {} } };
  remarkConditionalContent({ context: options.context, linkPrefix: options.linkPrefix })(
    tree,
    file,
  );
  return tree.children ?? [];
}

function attr(node: MdastNode, name: string): unknown {
  const attrs = node.attributes as { name: string; value: unknown }[] | undefined;
  return attrs?.find((a) => a.name === name)?.value;
}

const oss: StaticDocsRenderContext = { license: "oss", features: "all", vars: {} };
const premium: StaticDocsRenderContext = {
  license: "premium",
  features: { on: true },
  vars: { access_url: "https://x" },
};

test("without a context a data-cond div becomes a runtime Premium with the default callout", () => {
  const [node] = run([html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")]);
  assert.equal(node?.name, "Premium");
  const [callout, body] = node?.children ?? [];
  assert.equal(callout?.name, "PremiumCallout");
  assert.match(JSON.stringify(callout?.children), /Requires a Coder Premium license/);
  assert.match(JSON.stringify(body), /Body\./);
});

test("the callout comes from premium_callout frontmatter when present, as Markdown", () => {
  const [node] = run([html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")], {
    frontmatter: {
      premium_callout: "Needs **Premium**. See [pricing](https://coder.com/pricing).",
    },
  });
  const callout = node?.children?.[0];
  assert.equal(callout?.name, "PremiumCallout");
  assert.match(JSON.stringify(callout?.children), /"type":"strong"/);
  assert.match(JSON.stringify(callout?.children), /coder\.com\/pricing/);
});

test("a static oss context emits a PremiumNote; a static premium context splices the body", () => {
  const block = [html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")];
  const [note] = run(block, { context: oss });
  assert.equal(note?.name, "PremiumNote");
  assert.equal(note?.children?.[0]?.name, "PremiumCallout");
  const out = run(block, { context: premium });
  assert.equal(out.length, 1);
  assert.equal(out[0]?.type, "paragraph");
});

test("without a context a data-feature div becomes a runtime Experimental with a display name", () => {
  const [node] = run(
    [html('<div data-feature="mcp-server-http">'), para([text("Flagged.")]), html("</div>")],
    { frontmatter: { experiments: { "mcp-server-http": "MCP HTTP Server" } } },
  );
  assert.equal(node?.name, "Experimental");
  assert.equal(attr(node as MdastNode, "flag"), "mcp-server-http");
  assert.equal(attr(node as MdastNode, "displayName"), "MCP HTTP Server");
});

test("the display name falls back to the flag id when the page lists no experiments", () => {
  const [node] = run([html('<div data-feature="x-y">'), para([text("F.")]), html("</div>")]);
  assert.equal(attr(node as MdastNode, "displayName"), "x-y");
});

test("a static context with features: all emits an ExperimentalNote; a disabled flag drops the block", () => {
  const block = [
    html('<div data-feature="on">'),
    para([text("F.")]),
    html("</div>"),
    para([text("After.")]),
  ];
  const [note, after] = run(block, { context: oss });
  assert.equal(note?.name, "ExperimentalNote");
  assert.match(JSON.stringify(after), /After\./);
  const off = run(
    [html('<div data-feature="off">'), para([text("F.")]), html("</div>"), para([text("After.")])],
    {
      context: premium,
    },
  );
  assert.equal(off.length, 1);
  assert.match(JSON.stringify(off[0]), /After\./);
});

test("a static context with an explicit feature map emits ExperimentalNote only for a flag set to true", () => {
  const explicit: StaticDocsRenderContext = {
    license: "oss",
    features: { on: true, off: false },
    vars: {},
  };
  const [onNode] = run(
    [html('<div data-feature="on">'), para([text("F.")]), html("</div>")],
    { context: explicit },
  );
  assert.equal(onNode?.name, "ExperimentalNote");
  const offOut = run(
    [html('<div data-feature="off">'), para([text("F.")]), html("</div>"), para([text("After.")])],
    { context: explicit },
  );
  assert.equal(offOut.length, 1);
  assert.match(JSON.stringify(offOut[0]), /After\./);
});

// The two links this plugin injects are added AFTER the sync has prefixed
// every corpus link, and nothing downstream rewrites a root-absolute href, so
// without `linkPrefix` an archived version's annotations send the reader to
// the mainline pages.
const premiumBlock = [html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")];
const featureBlock = [html('<div data-feature="alpha">'), para([text("F.")]), html("</div>")];

test("linkPrefix prefixes both engine-generated annotation links", () => {
  const [note] = run(premiumBlock, { context: oss, linkPrefix: "/@0.1" });
  assert.match(JSON.stringify(note?.children?.[0]?.children), /"\/@0\.1\/admin\/licensing"/);

  const [experimental] = run(featureBlock, { context: oss, linkPrefix: "/@0.1" });
  assert.equal(attr(experimental as MdastNode, "href"), "/@0.1/install/releases/feature-stages");

  // The runtime pipeline (no static context) carries the same prop, so the
  // two pipelines cannot drift on where the link points.
  const [runtime] = run(featureBlock, { linkPrefix: "/@0.1" });
  assert.equal(runtime?.name, "Experimental");
  assert.equal(attr(runtime as MdastNode, "href"), "/@0.1/install/releases/feature-stages");
});

test("without a linkPrefix both annotation links are the bare corpus paths", () => {
  const [note] = run(premiumBlock, { context: oss });
  assert.match(
    JSON.stringify(note?.children?.[0]?.children),
    new RegExp(`"${LICENSING_PATH.replace(/\//g, "\\/")}"`),
  );
  const [experimental] = run(featureBlock, { context: oss });
  assert.equal(attr(experimental as MdastNode, "href"), FEATURE_STAGES_PATH);
});

test("a page's own premium_callout is passed through unprefixed", () => {
  // It is author Markdown the sync writes through verbatim; the prefix applies
  // to the engine's own default copy only.
  const [note] = run(premiumBlock, {
    context: oss,
    linkPrefix: "/@0.1",
    frontmatter: { premium_callout: "See [pricing](https://coder.com/pricing)." },
  });
  const callout = JSON.stringify(note?.children?.[0]?.children);
  assert.match(callout, /"https:\/\/coder\.com\/pricing"/);
  assert.doesNotMatch(callout, /@0\.1/);
});

test("a linkPrefix that is not a bare root-absolute path prefix throws", () => {
  assert.equal(assertLinkPrefix(""), "");
  assert.equal(assertLinkPrefix("/@2.29"), "/@2.29");
  for (const bad of ["@2.29", "/@2.29/", "//@2.29", "/@2.29?v=1", "/@2.29#top"]) {
    assert.throws(() => assertLinkPrefix(bad), /linkPrefix must be empty or start with/);
  }
});

test("a data-cond value other than premium is left un-rewritten", () => {
  const out = run([html('<div data-cond="oss">'), para([text("Body.")]), html("</div>")]);
  assert.equal(out[0]?.type, "html");
  assert.equal(out[0]?.value, '<div data-cond="oss">');
  // Unaffected by a static context: the value is checked before context
  // resolution runs at all.
  const withContext = run([html('<div data-cond="oss">'), para([text("Body.")]), html("</div>")], {
    context: oss,
  });
  assert.equal(withContext[0]?.type, "html");
});

test("a static context resolves vars to text or nothing", () => {
  // remark parses `<span data-var="x"></span>` as two adjacent inline html
  // nodes (see the pre-existing var tests below), so the tree is built that
  // way here too rather than as one combined node.
  const [p] = run(
    [para([text("Go to "), html('<span data-var="access_url">'), html("</span>"), text(".")])],
    { context: premium },
  );
  assert.deepEqual(
    (p?.children ?? []).map((c) => c.value),
    ["Go to ", "https://x", "."],
  );
  const [q] = run(
    [para([text("Go to "), html('<span data-var="missing">'), html("</span>"), text(".")])],
    { context: oss },
  );
  assert.deepEqual(
    (q?.children ?? []).map((c) => c.value),
    ["Go to ", "."],
  );
});

test("an unclosed gate is still left un-rewritten with or without a context", () => {
  const block = [html('<div data-cond="premium">'), para([text("Body.")])];
  assert.equal(run(block)[0]?.type, "html");
  assert.equal(run(block, { context: oss })[0]?.type, "html");
});

test("a data-cond div becomes a Premium with its content preserved", () => {
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Premium body.")]),
    html("</div>"),
  ]);
  assert.equal(out.length, 1);
  const node = out[0] as MdastNode;
  assert.equal(node.type, "mdxJsxFlowElement");
  assert.equal(node.name, "Premium");
  assert.match(JSON.stringify(node.children), /Premium body\./);
});

test("a data-feature div becomes an Experimental with a flag attribute", () => {
  const out = run([
    html('<div data-feature="workspace-proxies">'),
    para([text("Flagged body.")]),
    html("</div>"),
  ]);
  const node = out[0] as MdastNode;
  assert.equal(node.name, "Experimental");
  assert.equal(attr(node, "flag"), "workspace-proxies");
  assert.equal(attr(node, "cond"), undefined);
});

test("content sharing the closing delimiter's html node is kept, not dropped", () => {
  // Without a blank line, remark folds `<table>...</table>\n</div>` into one
  // html node; the delimiter split must re-inject the table.
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Intro.")]),
    html("<table><tr><td>important</td></tr></table>\n</div>"),
  ]);
  const node = out[0] as MdastNode;
  assert.equal(node.name, "Premium");
  assert.match(JSON.stringify(node.children), /important/);
});

test("nested plain divs inside a gate stay balanced", () => {
  const out = run([
    html('<div data-cond="premium">'),
    html('<div align="center">'),
    para([text("Centered premium.")]),
    html("</div>"),
    html("</div>"),
    para([text("After.")]),
  ]);
  assert.equal((out[0] as MdastNode).name, "Premium");
  assert.match(JSON.stringify((out[0] as MdastNode).children), /Centered premium/);
  assert.match(JSON.stringify(out[1]), /After\./);
});

test("a literal </div> inside an HTML comment does not close the gate early", () => {
  // A phantom close here would rewrite the marker but emit "Secret two." as an
  // ungated sibling — leaking it past both the Premium wrapper and the CSS
  // backstop.
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Secret one.")]),
    html("<!-- a stray </div> in a comment -->"),
    para([text("Secret two.")]),
    html("</div>"),
    para([text("Public tail.")]),
  ]);
  assert.equal(out.length, 2);
  const node = out[0] as MdastNode;
  assert.equal(node.name, "Premium");
  assert.match(JSON.stringify(node.children), /Secret one\./);
  assert.match(JSON.stringify(node.children), /Secret two\./);
  assert.doesNotMatch(JSON.stringify(out[1]), /Secret/);
});

test("a literal </div> inside a quoted attribute value does not close the gate early", () => {
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Secret one.")]),
    html('<img alt="</div>" src="./x.png">'),
    para([text("Secret two.")]),
    html("</div>"),
  ]);
  assert.equal(out.length, 1);
  const node = out[0] as MdastNode;
  assert.equal(node.name, "Premium");
  assert.match(JSON.stringify(node.children), /Secret two\./);
});

test("a literal </div> inside a bogus comment does not close the gate early", () => {
  // CommonMark HTML block types 3-5 (`<?`, `<!x`, `<![CDATA[`) reach the
  // plugin as raw html nodes; a spec parser consumes each as a bogus comment
  // through the first `>`, swallowing the `</div>` inside.
  for (const construct of [
    "<? a stray </div> in a processing instruction ?>",
    "<!X a stray </div> in a declaration >",
    "<![CDATA[ a stray </div> in a cdata section ]]>",
  ]) {
    const out = run([
      html('<div data-cond="premium">'),
      para([text("Secret one.")]),
      html(construct),
      para([text("Secret two.")]),
      html("</div>"),
      para([text("Public tail.")]),
    ]);
    assert.equal(out.length, 2, construct);
    const node = out[0] as MdastNode;
    assert.equal(node.name, "Premium", construct);
    assert.match(JSON.stringify(node.children), /Secret two\./);
    assert.doesNotMatch(JSON.stringify(out[1]), /Secret/);
  }
});

test("an unterminated gate div is left untouched", () => {
  const input = [html('<div data-cond="premium">'), para([text("Body.")])];
  const out = run(input);
  assert.equal((out[0] as MdastNode).type, "html");
  assert.equal((out[0] as MdastNode).value, '<div data-cond="premium">');
});

test("malformed markup inside a gate makes the gate swallow every remaining sibling", () => {
  // The truncated tag poisons the depth count (divDelta = Infinity), so no
  // later `</div>` — however many — can close the block. The gate must then
  // consume to the end of the sibling list: leaving the marker un-rewritten
  // fails open downstream, because rehype-raw drops the unterminated tag at
  // the raw-node boundary and the next real `</div>` closes the kept marker
  // div, pushing later siblings outside the CSS backstop.
  const out = run([
    html('<div data-cond="premium">'),
    html('<div class="unterminated'),
    html("</div> </div>"),
    para([text("Secret C.")]),
    html("</div>"),
    para([text("Trailing public text.")]),
  ]);
  assert.equal(out.length, 1);
  const node = out[0] as MdastNode;
  assert.equal(node.name, "Premium");
  const gated = JSON.stringify(node.children);
  assert.match(gated, /Secret C\./);
  // Fail closed: trailing content is over-hidden rather than risking a leak.
  assert.match(gated, /Trailing public text\./);
});

test("a non-gate div is left untouched", () => {
  const out = run([html('<div align="center">'), para([text("x")]), html("</div>")]);
  assert.equal((out[0] as MdastNode).type, "html");
});

test("an inline var span pair becomes a Var element", () => {
  // remark parses `<span data-var="x"></span>` as two adjacent inline html nodes.
  const out = run([
    para([
      text("Your URL is "),
      html('<span data-var="access_url">'),
      html("</span>"),
      text(" here."),
    ]),
  ]);
  const children = (out[0] as MdastNode).children as MdastNode[];
  assert.equal(children.length, 3);
  const v = children[1] as MdastNode;
  assert.equal(v.type, "mdxJsxTextElement");
  assert.equal(v.name, "Var");
  assert.equal(attr(v, "name"), "access_url");
});

test("a self-closing var span becomes a Var element", () => {
  const out = run([para([text("URL: "), html('<span data-var="access_url"/>'), text(" end")])]);
  const children = (out[0] as MdastNode).children as MdastNode[];
  const v = children[1] as MdastNode;
  assert.equal(v.type, "mdxJsxTextElement");
  assert.equal(attr(v, "name"), "access_url");
});

test("a var span with content between the tags is left untouched", () => {
  const out = run([para([html('<span data-var="x">'), text("fallback"), html("</span>")])]);
  const children = (out[0] as MdastNode).children as MdastNode[];
  assert.equal(children[0]?.type, "html");
});

test("gates transform inside containers (list items, blockquotes)", () => {
  const out = run([
    {
      type: "listItem",
      children: [html('<div data-cond="premium">'), para([text("In a list.")]), html("</div>")],
    },
  ]);
  const li = out[0] as MdastNode;
  assert.equal((li.children?.[0] as MdastNode).name, "Premium");
});
