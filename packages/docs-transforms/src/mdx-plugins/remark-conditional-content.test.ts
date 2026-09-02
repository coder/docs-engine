import assert from "node:assert/strict";
import test from "node:test";
import type { MdastNode } from "./mdast.js";
import { remarkConditionalContent } from "./remark-conditional-content.js";

const html = (value: string): MdastNode => ({ type: "html", value });
const text = (value: string): MdastNode => ({ type: "text", value });
const para = (children: MdastNode[]): MdastNode => ({ type: "paragraph", children });

function run(children: MdastNode[]): MdastNode[] {
  const tree: MdastNode = { type: "root", children };
  remarkConditionalContent()(tree);
  return tree.children ?? [];
}

function attr(node: MdastNode, name: string): unknown {
  const attrs = node.attributes as { name: string; value: unknown }[] | undefined;
  return attrs?.find((a) => a.name === name)?.value;
}

test("a data-cond div becomes a Gate with its content preserved", () => {
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Premium body.")]),
    html("</div>"),
  ]);
  assert.equal(out.length, 1);
  const gate = out[0] as MdastNode;
  assert.equal(gate.type, "mdxJsxFlowElement");
  assert.equal(gate.name, "Gate");
  assert.equal(attr(gate, "cond"), "premium");
  assert.equal(attr(gate, "feature"), undefined);
  assert.match(JSON.stringify(gate.children), /Premium body\./);
});

test("a data-feature div becomes a Gate with a feature attribute", () => {
  const out = run([
    html('<div data-feature="workspace-proxies">'),
    para([text("Flagged body.")]),
    html("</div>"),
  ]);
  const gate = out[0] as MdastNode;
  assert.equal(gate.name, "Gate");
  assert.equal(attr(gate, "feature"), "workspace-proxies");
  assert.equal(attr(gate, "cond"), undefined);
});

test("content sharing the closing delimiter's html node is kept, not dropped", () => {
  // Without a blank line, remark folds `<table>...</table>\n</div>` into one
  // html node; the delimiter split must re-inject the table.
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Intro.")]),
    html("<table><tr><td>important</td></tr></table>\n</div>"),
  ]);
  const gate = out[0] as MdastNode;
  assert.equal(gate.name, "Gate");
  assert.match(JSON.stringify(gate.children), /important/);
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
  assert.equal((out[0] as MdastNode).name, "Gate");
  assert.match(JSON.stringify((out[0] as MdastNode).children), /Centered premium/);
  assert.match(JSON.stringify(out[1]), /After\./);
});

test("a literal </div> inside an HTML comment does not close the gate early", () => {
  // A phantom close here would rewrite the marker but emit "Secret two." as an
  // ungated sibling — leaking it past both the Gate and the CSS backstop.
  const out = run([
    html('<div data-cond="premium">'),
    para([text("Secret one.")]),
    html("<!-- a stray </div> in a comment -->"),
    para([text("Secret two.")]),
    html("</div>"),
    para([text("Public tail.")]),
  ]);
  assert.equal(out.length, 2);
  const gate = out[0] as MdastNode;
  assert.equal(gate.name, "Gate");
  assert.match(JSON.stringify(gate.children), /Secret one\./);
  assert.match(JSON.stringify(gate.children), /Secret two\./);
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
  const gate = out[0] as MdastNode;
  assert.equal(gate.name, "Gate");
  assert.match(JSON.stringify(gate.children), /Secret two\./);
});

test("a literal </div> inside a bogus comment does not close the gate early", () => {
  // CommonMark HTML blocks types 3-5 (`<?`, `<!x`, `<![CDATA[`) reach the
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
    const gate = out[0] as MdastNode;
    assert.equal(gate.name, "Gate", construct);
    assert.match(JSON.stringify(gate.children), /Secret two\./);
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
  const gate = out[0] as MdastNode;
  assert.equal(gate.name, "Gate");
  const gated = JSON.stringify(gate.children);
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
  assert.equal((li.children?.[0] as MdastNode).name, "Gate");
});
