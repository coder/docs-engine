import assert from "node:assert/strict";
import { test } from "node:test";

import {
  divDelta,
  isRawTextElement,
  PLAINTEXT_ELEMENT,
  RAW_TEXT_ELEMENTS,
  scanTags,
  splitAtClosingDiv,
  tagTerminator,
} from "./html-delimiters.js";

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

test("scanTags reports every tag with its range and name, skipping comments, quoted values, and raw text", () => {
  const value =
    '<div data-cond="premium">text<span data-var="x"></span><!-- <b> --><img alt="<i>"><style>a</style></div>';
  const scan = scanTags(value);
  assert.equal(scan.bailed, false);
  assert.deepEqual(
    scan.tags.map((t) => [t.name, t.close, value.slice(t.index, t.end)]),
    [
      ["div", false, '<div data-cond="premium">'],
      ["span", false, '<span data-var="x">'],
      ["span", true, "</span>"],
      ["img", false, '<img alt="<i>">'],
      ["style", false, "<style>"],
      ["style", true, "</style>"],
      ["div", true, "</div>"],
    ],
  );
  // Case is normalized on the name; the range still covers the source text.
  assert.deepEqual(
    scanTags("<DIV></Div>").tags.map((t) => [t.name, t.close]),
    [
      ["div", false],
      ["div", true],
    ],
  );
});

test("scanTags bails on unterminated markup and after <plaintext>, keeping the tags seen so far", () => {
  assert.deepEqual(scanTags('<div class="x'), { tags: [], bailed: true });
  const plain = scanTags("<span></span><plaintext><div>");
  assert.equal(plain.bailed, true);
  assert.deepEqual(
    plain.tags.map((t) => t.name),
    ["span", "span", "plaintext"],
  );
  // Raw-text content is skipped, then the matching end tag is scanned as a tag.
  assert.deepEqual(
    scanTags("<style><div></style><div>").tags.map((t) => [t.name, t.close]),
    [
      ["style", false],
      ["style", true],
      ["div", false],
    ],
  );
  assert.equal(scanTags("<style>unterminated").bailed, true);
});

test("the raw-text vocabulary is shared: plaintext is raw text to EOF, noscript and pre are not raw text", () => {
  assert.equal(isRawTextElement(PLAINTEXT_ELEMENT), true);
  for (const name of RAW_TEXT_ELEMENTS) assert.equal(isRawTextElement(name), true);
  assert.equal(RAW_TEXT_ELEMENTS.has(PLAINTEXT_ELEMENT), false, "plaintext has no end tag");
  assert.equal(isRawTextElement("noscript"), false);
  assert.equal(isRawTextElement("pre"), false);
});

test("tagTerminator enters a quoted value only in attribute-value position", () => {
  // `class=it's`: the apostrophe is unquoted-value text, so the tag ends at `>`.
  assert.deepEqual(tagTerminator("<div class=it's>x", 4, null, false), {
    end: 15,
    quote: null,
    expectValue: false,
  });
  // A quoted value may contain `>`; the tag ends at the first `>` outside it.
  assert.equal(tagTerminator('<img alt="a>b">', 4, null, false).end, 14);
  // Line-oriented callers resume with the carried state.
  const open = tagTerminator('<div a="x', 4, null, false);
  assert.deepEqual(open, { end: null, quote: '"', expectValue: false });
  assert.equal(tagTerminator('y">', 0, open.quote, open.expectValue).end, 2);
});
