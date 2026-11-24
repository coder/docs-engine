import assert from "node:assert/strict";
import test from "node:test";

import { divDelta } from "./mdx-plugins/html-delimiters.js";
import {
  FrontmatterError,
  escapeCurlyBraces,
  extractTitle,
  findIncludeDirectives,
  headingIds,
  MAX_MARKDOWN_NESTING_DEPTH,
  isIndexFile,
  lastSeg,
  normalizeAngleBrackets,
  normalizeFences,
  normalizeManifestPath,
  normalizeStepHeadings,
  parseFrontmatter,
  rewriteContent,
  rewriteTarget,
  scanHtmlContent,
  scanMarkdownNesting,
  selfCloseVoidElements,
  slugSegment,
  stripBadgeLines,
  stripDoctoc,
  stripHtmlComments,
  titleCase,
} from "./transform.js";

test("slugSegment preserves case, strips .md, and dashes separators", () => {
  // Case and underscores survive: production URLs are the source filenames
  // verbatim (/about/contributing/CODE_OF_CONDUCT, /reference/cli/tokens_create),
  // and the engine ships no redirects yet, so any normalization breaks parity.
  assert.equal(slugSegment("Getting-Started.md"), "Getting-Started");
  assert.equal(slugSegment("CODE_OF_CONDUCT.md"), "CODE_OF_CONDUCT");
  // Underscores are kept: production URLs for the CLI reference use them
  // (coder.com/docs/reference/cli/tokens_create), so collapsing them to
  // dashes breaks URL parity for every such page.
  assert.equal(slugSegment("tokens_create.md"), "tokens_create");
  assert.equal(slugSegment("A B/C"), "A-B-C");
  assert.equal(slugSegment("---"), "page");
  assert.equal(slugSegment("--a b--"), "a-b");
  assert.equal(slugSegment(""), "page");
});

test("slugSegment never yields a dot, so no page slug can look like a version segment", () => {
  // The router reads a first segment matching v<major>.<minor> as a release line.
  for (const name of ["v2.38", "v2.38.md", "Release v2.38", "2.38.1", "v1.0-notes", ".hidden.md"]) {
    const slug = slugSegment(name);
    assert.equal(slug.includes("."), false, `${name} slugged to ${slug}`);
    assert.doesNotMatch(slug, /^v\d+\.\d+$/);
  }
});

test("isIndexFile matches index/readme case-insensitively", () => {
  assert.equal(isIndexFile("index.md"), true);
  assert.equal(isIndexFile("README.md"), true);
  assert.equal(isIndexFile("Readme.md"), true);
  assert.equal(isIndexFile("guide.md"), false);
});

test("normalizeManifestPath strips a leading ./ or /", () => {
  assert.equal(normalizeManifestPath("./a/b.md"), "a/b.md");
  assert.equal(normalizeManifestPath("/a/b.md"), "a/b.md");
  assert.equal(normalizeManifestPath(""), "");
  assert.equal(normalizeManifestPath(undefined), "");
});

test("titleCase converts separators and capitalizes words", () => {
  assert.equal(titleCase("getting-started"), "Getting Started");
  assert.equal(titleCase("a_b-c"), "A B C");
});

test("lastSeg returns the final path segment", () => {
  assert.equal(lastSeg("a/b/c"), "c");
  assert.equal(lastSeg("solo"), "solo");
});

test("normalizeFences maps language aliases and lowercases the info string", () => {
  assert.equal(normalizeFences("```ENV\nx\n```"), "```ini\nx\n```");
  assert.equal(normalizeFences("```pwsh\n```"), "```powershell\n```");
  assert.equal(normalizeFences("```JS\n```"), "```js\n```");
  // A closing fence and the fenced content are left untouched.
  assert.equal(normalizeFences("```\nENV\n```"), "```\nENV\n```");
  // Tilde fences are honored too.
  assert.equal(normalizeFences("~~~Bash\n~~~"), "~~~bash\n~~~");
});

const elapsedMs = (fn: () => unknown): number => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

test("line regexes stay linear on pathological input", () => {
  assert.ok(elapsedMs(() => slugSegment(`a${"-a".repeat(50_000)}-`)) < 500);
  assert.ok(elapsedMs(() => normalizeFences(`\`\`\`${" ".repeat(50_000)}x\r`)) < 500);
  assert.ok(elapsedMs(() => normalizeStepHeadings(`## Step 1:${"\t".repeat(5_000)}\r`)) < 500);
});

test("normalizeFences keeps a trailing carriage return on the opening fence", () => {
  assert.equal(normalizeFences("```JS\r\nx\r\n```\r"), "```js\r\nx\r\n```\r");
});

test("normalizeFences keeps the indent and the text after the info word", () => {
  assert.equal(normalizeFences("  ```  JS {1-3}\nx\n  ```"), "  ```js {1-3}\nx\n  ```");
  assert.equal(normalizeFences('````Go title="a`b"\n````'), '````go title="a`b"\n````');
  // An info string cut by a line terminator is not a fence, as before.
  assert.equal(normalizeFences("```JS x\u2028\nENV\n"), "```JS x\u2028\nENV\n");
});

test("normalizeFences stays linear on a fence line padded with whitespace", () => {
  const line = `\`\`\`${" ".repeat(100_000)}x\u2028`;
  const start = performance.now();
  assert.equal(normalizeFences(line), line);
  assert.ok(performance.now() - start < 1000);
});

test("normalizeStepHeadings rewrites 'Step N:' headings and skips fences", () => {
  assert.equal(normalizeStepHeadings("## Step 1: Install"), "## Install [#step-1-install] [step]");
  assert.equal(normalizeStepHeadings("### step 2: Do it"), "### Do it [#step-2-do-it] [step]");
  assert.equal(normalizeStepHeadings("## Step 3:\t Tidy \t"), "## Tidy [#step-3-tidy] [step]");
  assert.equal(normalizeStepHeadings("```\n## Step 1: Nope\n```"), "```\n## Step 1: Nope\n```");
});

test("normalizeStepHeadings keeps the id the classic site gave a step heading", () => {
  // coder/coder docs/admin/users/github-auth.md and docs/install/prepare/registry-mirror.md
  const md = [
    "## Step 1: Configure the OAuth application in GitHub",
    "",
    "## Step 2: Configure Coder with the OAuth credentials",
    "",
    "## Step 5: Configure the control plane or provisioners",
    "",
    "### `CODER_PROVISIONER_*` variables",
  ].join("\n");
  assert.deepEqual(normalizeStepHeadings(md).split("\n"), [
    "## Configure the OAuth application in GitHub [#step-1-configure-the-oauth-application-in-github] [step]",
    "",
    "## Configure Coder with the OAuth credentials [#step-2-configure-coder-with-the-oauth-credentials] [step]",
    "",
    "## Configure the control plane or provisioners [#step-5-configure-the-control-plane-or-provisioners] [step]",
    "",
    "### `CODER_PROVISIONER_*` variables",
  ]);
});

test("normalizeStepHeadings slugs inline HTML in a step heading by its text, as the classic site did", () => {
  const md = '## Step 1: Press <kbd title="Ctrl>C">Ctrl+C</kbd> to stop';
  assert.equal(
    normalizeStepHeadings(md),
    '## Press <kbd title="Ctrl>C">Ctrl+C</kbd> to stop [#step-1-press-ctrlc-to-stop] [step]',
  );
});

test("normalizeStepHeadings numbers a repeated step id as the classic site did", () => {
  const md =
    "## Step 1: Install\n\n### Step 1: Install\n\n## `Step 1: Install`\n\n## Step 1: Install";
  assert.deepEqual(
    normalizeStepHeadings(md)
      .split("\n")
      .filter((line) => line),
    [
      "## Install [#step-1-install] [step]",
      "### Install [#step-1-install-1] [step]",
      "## `Step 1: Install`",
      "## Install [#step-1-install-3] [step]",
    ],
  );
});

test("stripHtmlComments removes comments, preserves line count, keeps fenced", () => {
  assert.equal(stripHtmlComments("a <!-- x --> b").content, "a  b");
  assert.equal(stripHtmlComments("<!-- a\nb -->\ntail").content, "\n\ntail");
  assert.equal(stripHtmlComments("```\n<!-- keep -->\n```").content, "```\n<!-- keep -->\n```");
  // A comment inside a blockquoted fence is code, not a comment: left untouched.
  assert.equal(
    stripHtmlComments("> ```\n> <!-- keep -->\n> ```").content,
    "> ```\n> <!-- keep -->\n> ```",
  );
  // A comment inside an inline code span is code, not a comment: left untouched.
  assert.equal(
    stripHtmlComments("use `<!-- keep -->` inline").content,
    "use `<!-- keep -->` inline",
  );
  // A well-formed comment reports no unclosed opener.
  assert.equal(stripHtmlComments("a <!-- x --> b").unclosedCommentLine, null);
});

// The head of code-server's docs/termux.md at 910dcd28: doctoc --title puts the H1 in the block.
const DOCTOC_TERMUX = [
  "<!-- prettier-ignore-start -->",
  "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
  "<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->",
  "# Termux",
  "",
  "- [Install](#install)",
  "- [NPM Installation](#npm-installation)",
  "- [Known Issues](#known-issues)",
  "  - [Git won't work in `/sdcard`](#git-wont-work-in-sdcard)",
  "",
  "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
  "<!-- prettier-ignore-end -->",
  "",
  "## Install",
].join("\n");

// The head of code-server's docs/CODE_OF_CONDUCT.md, whose H1 also follows the block.
const DOCTOC_CODE_OF_CONDUCT = [
  "<!-- prettier-ignore-start -->",
  "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
  "<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->",
  "# Contributor Covenant Code of Conduct",
  "",
  "- [Contributor Covenant Code of Conduct](#contributor-covenant-code-of-conduct)",
  "  - [Our Pledge](#our-pledge)",
  "  - [Attribution](#attribution)",
  "",
  "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
  "<!-- prettier-ignore-end -->",
  "",
  "# Contributor Covenant Code of Conduct",
  "",
  "## Our Pledge",
].join("\n");

test("stripDoctoc blanks the generated list line for line and keeps the H1", () => {
  const out = stripDoctoc(DOCTOC_TERMUX).split("\n");
  const src = DOCTOC_TERMUX.split("\n");
  assert.equal(out.length, src.length);
  assert.equal(out[0], "<!-- prettier-ignore-start -->");
  assert.equal(out[3], "# Termux");
  assert.deepEqual(out.slice(4, 11), ["", "", "", "", "", "", ""]);
  assert.deepEqual(out.slice(11), src.slice(11));
  assert.equal(
    out.some((l) => l.includes("doctoc") || l.includes("](#")),
    false,
  );
});

test("stripDoctoc drops an in-block heading the page repeats after the block", () => {
  const out = stripDoctoc(DOCTOC_CODE_OF_CONDUCT).split("\n");
  assert.equal(out.length, DOCTOC_CODE_OF_CONDUCT.split("\n").length);
  assert.equal(out.filter((l) => l === "# Contributor Covenant Code of Conduct").length, 1);
  assert.equal(out[12], "# Contributor Covenant Code of Conduct");
  assert.equal(
    out.some((l) => l.includes("](#")),
    false,
  );
});

test("stripDoctoc removes doctoc's default title along with the list", () => {
  const page = [
    "# Page",
    "",
    "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
    "<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->",
    "**Table of Contents**  *generated with [DocToc](https://github.com/thlorenz/doctoc)*",
    "",
    "- [Usage](#usage)",
    "",
    "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
    "",
    "## Usage",
  ].join("\n");
  assert.equal(stripDoctoc(page), `# Page\n${"\n".repeat(8)}\n## Usage`);
});

test("stripDoctoc keeps only a level-1 heading from the block", () => {
  const page = [
    "# Page",
    "",
    "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
    "## Contents",
    "",
    "- [A](#a)",
    "",
    "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
    "",
    "## A",
  ].join("\n");
  assert.equal(stripDoctoc(page), `# Page\n${"\n".repeat(7)}\n## A`);
});

test("stripDoctoc drops an in-block H1 the page repeats with different spacing", () => {
  for (const repeat of ["#  Title", "# Title #", "#\tTitle  ", "   # Title"]) {
    const page = [
      "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
      "# Title",
      "",
      "- [A](#a)",
      "",
      "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
      "",
      repeat,
      "",
      "## A",
    ].join("\n");
    const out = stripDoctoc(page).split("\n");
    assert.equal(out[1], "", repeat);
    assert.equal(out[7], repeat);
  }
});

test("stripDoctoc leaves fenced examples, unterminated blocks and plain pages alone", () => {
  const fenced = "```md\n<!-- START doctoc -->\n- [A](#a)\n<!-- END doctoc -->\n```";
  assert.equal(stripDoctoc(fenced), fenced);
  const unterminated = "<!-- START doctoc -->\n- [A](#a)\n\n## A";
  assert.equal(stripDoctoc(unterminated), unterminated);
  assert.equal(stripDoctoc("# Page\n\n- [A](#a)\n"), "# Page\n\n- [A](#a)\n");
});

// code-server's docs/README.md at the pinned commit.
const CODE_SERVER_BADGES =
  '[!["GitHub Discussions"](https://img.shields.io/badge/%20GitHub-%20Discussions-gray.svg?longCache=true&logo=github&colorB=purple)](https://github.com/coder/code-server/discussions) [!["Join us on Slack"](https://img.shields.io/badge/join-us%20on%20slack-gray.svg?longCache=true&logo=slack&colorB=brightgreen)](https://coder.com/community) [![Twitter Follow](https://img.shields.io/twitter/follow/CoderHQ?label=%40CoderHQ&style=social)](https://twitter.com/coderhq) [![Discord](https://img.shields.io/discord/747933592273027093)](https://discord.com/invite/coder) [![See latest](https://img.shields.io/static/v1?label=Docs&message=see%20latest&color=blue)](https://coder.com/docs/code-server/latest)';

test("stripBadgeLines blanks a line of shields.io badges and keeps the rest", () => {
  const page = ["# code-server", "", CODE_SERVER_BADGES, "", "Run VS Code anywhere."].join("\n");
  assert.equal(stripBadgeLines(page), "# code-server\n\n\n\nRun VS Code anywhere.");
  assert.equal(stripBadgeLines("![CI](https://img.shields.io/badge/ci-ok-green)"), "");
});

test("stripBadgeLines leaves prose, other images and fenced badges alone", () => {
  const page = [
    `See ${CODE_SERVER_BADGES}`,
    "![Screenshot](./assets/screenshot-1.png)",
    "[![Logo](https://example.com/badge.svg)](https://example.com)",
    "```md",
    CODE_SERVER_BADGES,
    "```",
  ].join("\n");
  assert.equal(stripBadgeLines(page), page);
});

test("stripHtmlComments reports an unclosed comment by its opening line", () => {
  // Opens on line 5 and never closes; the returned 1-based line lets the caller fail.
  const { content, unclosedCommentLine } = stripHtmlComments(
    "# T\n\nFirst.\n\n<!-- unclosed\n\nrest\n",
  );
  assert.equal(unclosedCommentLine, 5);
  assert.equal(content.startsWith("# T\n\nFirst.\n\n"), true);
  assert.equal(content.includes("rest"), false);
});

test("normalizeAngleBrackets rewrites autolinks and escapes stray <", () => {
  assert.equal(normalizeAngleBrackets("<https://x.dev>"), "[https://x.dev](https://x.dev)");
  assert.equal(normalizeAngleBrackets("<a@b.com>"), "[a@b.com](mailto:a@b.com)");
  assert.equal(normalizeAngleBrackets("a < b"), "a \\< b");
  // Real tags and inline code are left untouched.
  assert.equal(normalizeAngleBrackets("<div>"), "<div>");
  assert.equal(normalizeAngleBrackets("`a < b`"), "`a < b`");
  // A CommonMark angle-bracket link destination is left intact (rewriting it would nest brackets).
  assert.equal(
    normalizeAngleBrackets(
      "[self-hosted](<https://en.wikipedia.org/wiki/Self-hosting_(web_services)>)",
    ),
    "[self-hosted](<https://en.wikipedia.org/wiki/Self-hosting_(web_services)>)",
  );
  // A plain parenthetical autolink has no "]" before "(", so it is still rewritten.
  assert.equal(normalizeAngleBrackets("(<https://x.dev>)"), "([https://x.dev](https://x.dev))");
  // The same lookbehind guards a bracketed email destination.
  assert.equal(normalizeAngleBrackets("[me](<a@b.com>)"), "[me](<a@b.com>)");
});

test("escapeCurlyBraces escapes braces in prose but not code", () => {
  assert.equal(escapeCurlyBraces("use {id} here"), "use \\{id\\} here");
  assert.equal(escapeCurlyBraces("`{id}`"), "`{id}`");
  assert.equal(escapeCurlyBraces("```\n{id}\n```"), "```\n{id}\n```");
});

test("selfCloseVoidElements self-closes void tags outside code", () => {
  assert.equal(selfCloseVoidElements("a<br>b"), "a<br />b");
  assert.equal(selfCloseVoidElements('<img src="x">'), '<img src="x" />');
  // Already self-closed and inline code are left byte-identical.
  assert.equal(selfCloseVoidElements("<br/>"), "<br/>");
  assert.equal(selfCloseVoidElements("`<br>`"), "`<br>`");
});

test("selfCloseVoidElements keeps a '>' inside a quoted attribute value", () => {
  assert.equal(
    selfCloseVoidElements('<img src="dashboard.png" alt="Templates > Create">'),
    '<img src="dashboard.png" alt="Templates > Create" />',
  );
  assert.equal(
    selfCloseVoidElements('<img alt="Click -> Deploy">'),
    '<img alt="Click -> Deploy" />',
  );
});

test("selfCloseVoidElements does not backtrack catastrophically on an unclosed opener", () => {
  // Overlapping VOID_TAG alternatives used to backtrack exponentially (~4-5x per
  // 2 chars) on a void-tag opener full of alternating quotes with no ">" closing
  // the tag. 44 quote chars is where the old regex measured >1s but still
  // terminated, so a regression fails the assertion below instead of hanging the
  // runner (node:test's timeout cannot interrupt a synchronous regex). The "a > b"
  // prefix keeps the segment past the includes(">") fast path so the regex itself
  // is exercised; the ">" sits before "<hr", so the opener is still unclosed.
  const payload = `a > b <hr ${"'\"".repeat(22)}`;
  const start = performance.now();
  assert.equal(selfCloseVoidElements(payload), payload);
  assert.ok(performance.now() - start < 1000, "VOID_TAG backtracked catastrophically");
});

test("selfCloseVoidElements reads a stray quote in an unquoted value as the tokenizer does", () => {
  assert.equal(selfCloseVoidElements("<img alt=Bob's>"), "<img alt=Bob's />");
});

test("selfCloseVoidElements stops at a tag the line never terminates", () => {
  assert.equal(selfCloseVoidElements('<img alt="a> <br>'), '<img alt="a> <br>');
});

test("scanHtmlContent reports an unclosed raw-text element by tag and source line", () => {
  const { unclosedRawText } = scanHtmlContent("# T\n\n<script>\nvar x = 1\n\nSwallowed.\n");
  assert.deepEqual(unclosedRawText, { tag: "script", line: 3 });
  // parse5 ignores the self-closing slash on raw-text elements, so a
  // "self-closed" iframe swallows content the same way.
  const iframe = scanHtmlContent('<iframe src="https://x" />\n\nSwallowed.\n');
  assert.deepEqual(iframe.unclosedRawText, { tag: "iframe", line: 1 });
});

test("scanHtmlContent accepts closed raw-text elements and code-span/fence mentions", () => {
  assert.equal(scanHtmlContent("<script>\nvar x = 1\n</script>\n").unclosedRawText, null);
  assert.equal(scanHtmlContent('<iframe src="x"></iframe>').unclosedRawText, null);
  // Inside inline code or a fence a tag is a code node, never raw HTML.
  assert.equal(scanHtmlContent("use the `<script>` tag").unclosedRawText, null);
  assert.equal(scanHtmlContent("```html\n<script>\n```\n").unclosedRawText, null);
  // `</scriptx>` must not close a script element.
  assert.deepEqual(scanHtmlContent("<script></scriptx>").unclosedRawText, {
    tag: "script",
    line: 1,
  });
});

test("scanHtmlContent strips <include> elements and records their lines", () => {
  const scan = scanHtmlContent("before\n\n<include>../../../../.env</include>\n\nafter\n");
  assert.deepEqual(scan.includeLines, [3]);
  assert.doesNotMatch(scan.content, /include|\.env/);
  // Line count is preserved so caller-side line attribution stays valid.
  assert.equal(scan.content.split("\n").length, 6);
  assert.match(scan.content, /before\n\n\n\nafter\n/);
  // Inside a fence an include is a code example, not an element.
  const fenced = scanHtmlContent("```\n<include>x</include>\n```\n");
  assert.deepEqual(fenced.includeLines, []);
  assert.match(fenced.content, /<include>x<\/include>/);
});

test("scanHtmlContent measures element nesting depth, ignoring voids and autolinks", () => {
  const nested = scanHtmlContent("<div><div><span>x</span></div></div>");
  assert.equal(nested.maxNestingDepth, 3);
  assert.equal(nested.maxNestingLine, 1);
  // Void elements and self-closed tags never nest; autolinks are not tags.
  const flat = scanHtmlContent("<br>\n<img src=x>\n<Gate feature=x />\n<https://example.com>\n");
  assert.equal(flat.maxNestingDepth, 0);
  // An unbalanced close never drives the depth negative.
  assert.equal(scanHtmlContent("</div></div><div>x</div>").maxNestingDepth, 1);
});

test("scanHtmlContent catches tags that span lines (a newline inside the tag)", () => {
  // CommonMark HTML-block openers and MDX JSX tags may legally span lines, so
  // a newline inside the tag must not bypass any of the three checks.
  // (1) A multi-line <include> is still recorded AND stripped from the output.
  const inc = scanHtmlContent("before\n\n<include\n>../../../../.env</include>\n\nafter\n");
  assert.deepEqual(inc.includeLines, [3]);
  assert.doesNotMatch(inc.content, /include|\.env/);
  assert.equal(inc.content.split("\n").length, 7);
  // A quoted ">" inside a multi-line include tag does not end it early.
  const quoted = scanHtmlContent('<include data-x="a>b"\n>secret</include>\n');
  assert.deepEqual(quoted.includeLines, [1]);
  assert.doesNotMatch(quoted.content, /secret|include/);
  // (2) `<script` alone still opens a type-1 HTML block; report it whether its
  // ">" arrives on a later line or never arrives at all.
  assert.deepEqual(scanHtmlContent("<script\nsrc=x>\nSwallowed.\n").unclosedRawText, {
    tag: "script",
    line: 1,
  });
  assert.deepEqual(scanHtmlContent("# T\n\n<script\nsrc=x\nSwallowed.\n").unclosedRawText, {
    tag: "script",
    line: 3,
  });
  // ...and a multi-line script that IS closed stays clean.
  assert.equal(scanHtmlContent("<script\nsrc=x>\n</script>\n").unclosedRawText, null);
  // (3) Multi-line open tags still count toward nesting depth.
  const nested = scanHtmlContent("<div\nclass=a>\n<div\nclass=b>x</div></div>");
  assert.equal(nested.maxNestingDepth, 2);
  assert.equal(nested.maxNestingLine, 3);
  // Non-include multi-line tags are preserved byte-identical in the content.
  const keep = scanHtmlContent("<div\nclass=a>x</div>");
  assert.equal(keep.content, "<div\nclass=a>x</div>");
});

test("scanHtmlContent: a partial opener is not shadowed by a complete tag later on the line", () => {
  // An unterminated quoted attribute hides the opener's own ">" from the
  // complete-tag regex, which then matches the later <b>; the opener must win
  // (it starts first), not vanish as plain text.
  assert.deepEqual(scanHtmlContent('<style x="a <b>').unclosedRawText, {
    tag: "style",
    line: 1,
  });
  assert.deepEqual(scanHtmlContent('# T\n\n<style x="a <b>\nSwallowed.\n').unclosedRawText, {
    tag: "style",
    line: 3,
  });
  // The include scan is bypassed by the same shadowing.
  const inc = scanHtmlContent('<include x="a <b>\n../../../../.env\n');
  assert.deepEqual(inc.includeLines, [1]);
  assert.doesNotMatch(inc.content, /include|\.env/);
  // A quoted ">" inside the partial region does not terminate the opener.
  assert.deepEqual(scanHtmlContent('<style x="a > b <i>\nSwallowed.\n').unclosedRawText, {
    tag: "style",
    line: 1,
  });
  // The phantom later tag must not skew the nesting depth either.
  assert.equal(scanHtmlContent('<style x="a <b>').maxNestingDepth, 0);
  // Well-formed tags still win over their own bare-opener prefix.
  const fine = scanHtmlContent('<div class="a">x</div>');
  assert.equal(fine.maxNestingDepth, 1);
  assert.equal(fine.content, '<div class="a">x</div>');
  assert.equal(fine.unclosedRawText, null);
  assert.equal(fine.unterminatedTag, null);
});

test("scanHtmlContent: an opaque region does not blind the include scan", () => {
  // An unclosed raw-text element consumes to EOF, but the <include> removal is
  // unconditional: the element must still be stripped and reported.
  const raw = scanHtmlContent("<script>\nvar x = 1\n<include>../../../../.env</include>\nrest\n");
  assert.deepEqual(raw.unclosedRawText, { tag: "script", line: 1 });
  assert.deepEqual(raw.includeLines, [3]);
  assert.doesNotMatch(raw.content, /<include/i);
  // Same for an include hidden inside an unterminated quoted attribute.
  const pend = scanHtmlContent('<div a="\n<include>../../../../.env</include>\n');
  assert.deepEqual(pend.includeLines, [2]);
  assert.doesNotMatch(pend.content, /<include/i);
  // A properly closed raw-text body still reports and strips an include.
  const closed = scanHtmlContent("<script>\n<include>x</include>\n</script>\n");
  assert.deepEqual(closed.includeLines, [2]);
  assert.doesNotMatch(closed.content, /<include/i);
  assert.equal(closed.unclosedRawText, null);
});

test("scanHtmlContent reports a non-raw-text tag left unterminated at EOF", () => {
  // `<div a="` keeps parse5's tokenizer inside the tag to end of input,
  // swallowing the rest of the page exactly like an unclosed <script>.
  const scan = scanHtmlContent('# T\n\n<div a="\nSwallowed.\n');
  assert.deepEqual(scan.unterminatedTag, { tag: "div", line: 3 });
  assert.equal(scan.unclosedRawText, null);
  // A raw-text opener in the same state reports as unclosed raw text instead.
  const rawText = scanHtmlContent('<script a="\nSwallowed.\n');
  assert.deepEqual(rawText.unclosedRawText, { tag: "script", line: 1 });
  assert.equal(rawText.unterminatedTag, null);
  // Terminated tags report nothing.
  assert.equal(scanHtmlContent("<div a=1>x</div>").unterminatedTag, null);
});

test("scanHtmlContent: a quote in prose angle brackets is not an attribute value", () => {
  // parse5 enters the quoted-attribute state only from attribute-value
  // position — directly after "=", optional whitespace allowed. A stray quote
  // anywhere else is an attribute-name character. Pre-fix, the apostrophe in
  // "team's" opened a phantom quoted value, hid the ">", consumed to EOF, and
  // landed plain prose in the strict-fatal unterminatedTags group.
  const prose = scanHtmlContent("Enter <your team's name> here.\n\nMore prose.\n");
  assert.equal(prose.unterminatedTag, null);
  assert.equal(prose.unclosedRawText, null);
  assert.deepEqual(prose.includeLines, []);
  assert.equal(prose.content, "Enter <your team's name> here.\n\nMore prose.\n");
  // Close cousins: a double quote in bracketed prose, and an apostrophe among
  // attributes after a real tag name (the tag still ends at its ">").
  assert.equal(scanHtmlContent('See <the "big red" switch> to enable it.\n').unterminatedTag, null);
  const attrs = scanHtmlContent("<div data-x note's title=ok>x</div>");
  assert.equal(attrs.unterminatedTag, null);
  assert.equal(attrs.maxNestingDepth, 1);
  // A contraction right after a complete tag is plain text.
  const after = scanHtmlContent("the <code>'s content, or the <div>'s\n</div>");
  assert.equal(after.unterminatedTag, null);
  assert.equal(after.unclosedRawText, null);
  // Whitespace between "=" and the quote still opens a value (parse5's
  // before-attribute-value state skips whitespace), including across lines.
  const spaced = scanHtmlContent('<div a =\n"x > y">z</div>');
  assert.equal(spaced.unterminatedTag, null);
  assert.equal(spaced.maxNestingDepth, 1);
  // A quote after an unquoted value has begun is literal text, not a value
  // opener: the ">" still terminates the tag.
  assert.equal(scanHtmlContent("<div\ntitle=it's>x</div>").unterminatedTag, null);
});

test("scanHtmlContent: quoted-value and partial-opener protections still hold", () => {
  // A quoted attribute value may contain a close tag; it never counts.
  const img = scanHtmlContent('<div><img alt="</div>" src=x></div>');
  assert.equal(img.maxNestingDepth, 1);
  assert.equal(img.unterminatedTag, null);
  assert.equal(img.content, '<div><img alt="</div>" src=x></div>');
  // An unterminated quoted value opened after "=" still latches the opener.
  assert.deepEqual(scanHtmlContent('<style x="a <b>').unclosedRawText, {
    tag: "style",
    line: 1,
  });
  // A genuinely unterminated tag still reports.
  assert.deepEqual(scanHtmlContent('<div a="\nSwallowed.\n').unterminatedTag, {
    tag: "div",
    line: 1,
  });
});

test("scanHtmlContent raw-text list matches scanDivTags: noembed and noframes", () => {
  // With scriptingEnabled: false, parse5 still treats noembed/noframes content
  // as raw text unconditionally — same list as remark-coder-tabs's RAW_TEXT.
  assert.deepEqual(scanHtmlContent("<noembed>\nSwallowed.\n").unclosedRawText, {
    tag: "noembed",
    line: 1,
  });
  assert.deepEqual(scanHtmlContent("<noframes>\nSwallowed.\n").unclosedRawText, {
    tag: "noframes",
    line: 1,
  });
  assert.equal(scanHtmlContent("<noembed>x</noembed>").unclosedRawText, null);
  assert.equal(scanHtmlContent("<noframes>x</noframes>").unclosedRawText, null);
});

test("escapeCurlyBraces leaves braces inside a raw HTML block untouched", () => {
  // A block-level tag on its own line is a CommonMark HTML block. rehype-raw parses
  // it with parse5, where a markdown backslash is not an escape but literal text, so
  // an inserted backslash would render as visible corruption. The braces must survive.
  assert.equal(
    escapeCurlyBraces("<td>use {var} placeholder</td>"),
    "<td>use {var} placeholder</td>",
  );
  // Every line of a multi-line raw HTML table is inside the block.
  const table = "<table>\n<tr>\n<td>{owner}</td>\n</tr>\n</table>";
  assert.equal(escapeCurlyBraces(table), table);
  // The block ends at the blank line, so prose after it is still escaped.
  assert.equal(
    escapeCurlyBraces("<table>\n<td>{a}</td>\n</table>\n\nthen {b}"),
    "<table>\n<td>{a}</td>\n</table>\n\nthen \\{b\\}",
  );
});

test("normalizeAngleBrackets leaves a stray < inside a raw HTML block untouched", () => {
  assert.equal(normalizeAngleBrackets("<td>< 1 GB</td>"), "<td>< 1 GB</td>");
  const table = "<table>\n<tr>\n<td>< 1 GB</td>\n</tr>\n</table>";
  assert.equal(normalizeAngleBrackets(table), table);
  // Prose after the block still gets a stray < escaped.
  assert.equal(
    normalizeAngleBrackets("<table>\n<td>a < b</td>\n</table>\n\nc < d"),
    "<table>\n<td>a < b</td>\n</table>\n\nc \\< d",
  );
});

test("extractTitle finds the first H1, else falls back", () => {
  assert.deepEqual(extractTitle("# Hello\n\nbody", "a/b"), {
    title: "Hello",
    h1Line: 0,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
  // Backticks are stripped from the title.
  assert.deepEqual(extractTitle("# `coder`", "x"), {
    title: "coder",
    h1Line: 0,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
  // Falls back to the manifest title when there is no H1.
  assert.deepEqual(extractTitle("no heading", "a/b", new Map([["a/b", { title: "Meta" }]])), {
    title: "Meta",
    h1Line: -1,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
  // Falls back to a title-cased last segment when nothing else matches.
  assert.deepEqual(extractTitle("no heading", "guides/quick-start"), {
    title: "Quick Start",
    h1Line: -1,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
});

test("extractTitle reads frontmatter and ignores the make gen comment", () => {
  // make gen prepends a "# Code generated ..." line that would match the H1 scan;
  // the title must come from frontmatter and the whole block must be stripped.
  const makeGen =
    "---\n# Code generated by make gen. DO NOT EDIT.\ntitle: General\n---\n\n## Section\n";
  assert.deepEqual(extractTitle(makeGen, "reference/api/general"), {
    title: "General",
    h1Line: -1,
    frontmatterEnd: 4,
    description: null,
    premiumCallout: null,
  });
  // A frontmatter description is returned alongside the title.
  const withDesc = "---\ntitle: ssh\ndescription: Start a shell\n---\n\nBody\n";
  assert.deepEqual(extractTitle(withDesc, "reference/cli/ssh"), {
    title: "ssh",
    h1Line: -1,
    frontmatterEnd: 4,
    description: "Start a shell",
    premiumCallout: null,
  });
  // A frontmatter title wins over a body H1, but the H1 is still located to strip it.
  const both = "---\ntitle: Front\n---\n\n# Body H1\n\ntext";
  assert.deepEqual(extractTitle(both, "x"), {
    title: "Front",
    h1Line: 4,
    frontmatterEnd: 3,
    description: null,
    premiumCallout: null,
  });
  // Homepage shape: a title-less frontmatter block is stripped and the title
  // falls back to the body H1, so the block never renders as plain text.
  const homepage = "---\nmarkdown_url: /docs.md\n---\n\n# About\n\nbody\n";
  assert.deepEqual(extractTitle(homepage, ""), {
    title: "About",
    h1Line: 4,
    frontmatterEnd: 3,
    description: null,
    premiumCallout: null,
  });
});

test("extractTitle ignores an H1 inside an HTML comment", () => {
  // Extraction runs on raw content before sync.ts strips comments, so a commented
  // "# TODO" must not ship as the frontmatter title over the real H1 below it.
  assert.deepEqual(extractTitle("<!--\n# TODO -->\n# Real Title\n\nbody", "x"), {
    title: "Real Title",
    h1Line: 2,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
  // A "<!--" opened mid-line is inline raw HTML, not an HTML block (no CommonMark
  // start condition matches line 0), so only comment-stripping catches it. Without
  // it, "TODO: rename this" ships as the title while stripHtmlComments in sync.ts
  // removes that H1 from the body, leaving "# Real Title" as a duplicate heading.
  assert.deepEqual(
    extractTitle("Intro paragraph. <!--\n# TODO: rename this\n-->\n\n# Real Title", "x"),
    {
      title: "Real Title",
      h1Line: 4,
      frontmatterEnd: 0,
      description: null,
      premiumCallout: null,
    },
  );
});

test("extractTitle treats U+2028/U+2029 in an H1 as line content", () => {
  // The file is only split on "\n", so these terminators sit inside a "line";
  // a "."-based regex excludes them and would silently skip the H1, leaving it
  // unstripped and the title on a fallback.
  assert.deepEqual(extractTitle("# Real\u2028Title\n\nbody", "x"), {
    title: "Real\u2028Title",
    h1Line: 0,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
  // A trailing U+2029 is whitespace, not part of the title.
  assert.deepEqual(extractTitle("# Title\u2029\n\nbody", "x"), {
    title: "Title",
    h1Line: 0,
    frontmatterEnd: 0,
    description: null,
    premiumCallout: null,
  });
});

test("parseFrontmatter reads a flat block and ignores non-frontmatter", () => {
  // A make gen block: the comment line is skipped and endLine is the first body line.
  assert.deepEqual(
    parseFrontmatter("---\n# Code generated by make gen. DO NOT EDIT.\ntitle: General\n---\nbody"),
    { title: "General", description: null, premiumCallout: null, endLine: 4 },
  );
  // Surrounding quotes on a value are stripped.
  assert.deepEqual(parseFrontmatter('---\ntitle: "A B"\n---\n'), {
    title: "A B",
    description: null,
    premiumCallout: null,
    endLine: 3,
  });
  // A nested YAML value is still a valid mapping, so endLine covers the whole block.
  assert.deepEqual(
    parseFrontmatter(
      "---\n# Code generated by make gen. DO NOT EDIT.\ntitle: Chats\ndescription: X\nstate:\n  - early access\n---\nbody",
    ),
    { title: "Chats", description: "X", premiumCallout: null, endLine: 7 },
  );
  // No leading --- means no frontmatter.
  assert.deepEqual(parseFrontmatter("# Title\n\nbody"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 0,
  });
  // A --- block that is not a mapping is a thematic break, not frontmatter.
  assert.deepEqual(parseFrontmatter("---\njust prose\n---\n"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 0,
  });
  // An unterminated block is not frontmatter.
  assert.deepEqual(parseFrontmatter("---\ntitle: X\n"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 0,
  });
});

test("parseFrontmatter decodes YAML escapes and only treats mappings as frontmatter", () => {
  // A quoted description with YAML escapes decodes to real inner quotes.
  assert.deepEqual(
    parseFrontmatter('---\ntitle: ssh\ndescription: "Add a host \\"ssh x\\""\n---\nbody'),
    { title: "ssh", description: 'Add a host "ssh x"', premiumCallout: null, endLine: 4 },
  );
  // Extra keys are fine: the block is still a mapping, so it is frontmatter.
  assert.deepEqual(parseFrontmatter("---\nfoo: bar\ntitle: T\n---\nbody"), {
    title: "T",
    description: null,
    premiumCallout: null,
    endLine: 4,
  });
  // A title-less mapping is still frontmatter (the docs homepage shape), so the
  // whole block is stripped and the key never renders as plain text.
  assert.deepEqual(parseFrontmatter("---\nmarkdown_url: /docs.md\n---\n\nbody"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 3,
  });
  // A non-string title/description scalar is treated as absent.
  assert.deepEqual(parseFrontmatter("---\ntitle: 123\n---\nbody"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 3,
  });
});

test("parseFrontmatter returns premium_callout when set", () => {
  const fm = parseFrontmatter("---\ntitle: T\npremium_callout: Needs **Premium**.\n---\nBody\n");
  assert.equal(fm.premiumCallout, "Needs **Premium**.");
  assert.equal(parseFrontmatter("---\ntitle: T\n---\nBody\n").premiumCallout, null);
});

test("parseFrontmatter exposes the raw premium_callout value, untouched by pick", () => {
  // A caller that must tell "absent" apart from "present but not a usable
  // string" (to report the latter as malformed) needs the type-preserving raw
  // value: pick() already collapses both to null on premiumCallout.
  const withValue = parseFrontmatter(
    "---\ntitle: T\npremium_callout: Needs **Premium**.\n---\nBody\n",
  );
  assert.equal(withValue.premiumCalloutRaw, "Needs **Premium**.");
  const absent = parseFrontmatter("---\ntitle: T\n---\nBody\n");
  assert.equal("premiumCalloutRaw" in absent, false);
  const empty = parseFrontmatter('---\ntitle: T\npremium_callout: ""\n---\nBody\n');
  assert.equal(empty.premiumCalloutRaw, "");
  const numeric = parseFrontmatter("---\ntitle: T\npremium_callout: 42\n---\nBody\n");
  assert.equal(numeric.premiumCalloutRaw, 42);
  const list = parseFrontmatter("---\ntitle: T\npremium_callout:\n  - a\n  - b\n---\nBody\n");
  assert.deepEqual(list.premiumCalloutRaw, ["a", "b"]);
});

test("parseFrontmatter exposes the raw toc_depth value, present exactly when the key is", () => {
  const withValue = parseFrontmatter("---\ntitle: T\ntoc_depth: 4\n---\nBody\n");
  assert.equal(withValue.tocDepthRaw, 4);
  const absent = parseFrontmatter("---\ntitle: T\n---\nBody\n");
  assert.equal("tocDepthRaw" in absent, false);
  // Whatever YAML parsed, untouched: the sync decides what is valid.
  const quoted = parseFrontmatter('---\ntitle: T\ntoc_depth: "4"\n---\nBody\n');
  assert.equal(quoted.tocDepthRaw, "4");
  const fraction = parseFrontmatter("---\ntitle: T\ntoc_depth: 3.5\n---\nBody\n");
  assert.equal(fraction.tocDepthRaw, 3.5);
  // extractTitle threads it through on the same terms.
  assert.equal(extractTitle("---\ntitle: T\ntoc_depth: 5\n---\nBody\n", "t").tocDepthRaw, 5);
  assert.equal("tocDepthRaw" in extractTitle("# T\n\nBody\n", "t"), false);
});

test("parseFrontmatter throws a labeled FrontmatterError on invalid YAML", () => {
  // An opened/closed block whose body is invalid YAML throws a labeled
  // FrontmatterError so the sync can name the offending file.
  assert.throws(
    () => parseFrontmatter('---\ntitle: "unterminated\n---\nbody'),
    (err) =>
      err instanceof FrontmatterError &&
      err.name === "FrontmatterError" &&
      typeof err.reason === "string" &&
      err.reason.length > 0,
  );
});

test("parseFrontmatter rejects a closing delimiter with trailing text", () => {
  // The YAML parser closes "---# Heading" mid-line; counting whole lines would
  // silently delete "# Heading" from the body, so the close is rejected and the
  // whole block stays content.
  assert.deepEqual(parseFrontmatter("---\ntitle: X\n---# Heading\nbody"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 0,
  });
  assert.deepEqual(parseFrontmatter("---\ntitle: X\n--- trailing\nbody"), {
    title: null,
    description: null,
    premiumCallout: null,
    endLine: 0,
  });
  // A close directly at EOF (no trailing newline) is still frontmatter.
  assert.deepEqual(parseFrontmatter("---\ntitle: X\n---"), {
    title: "X",
    description: null,
    premiumCallout: null,
    endLine: 3,
  });
});

test("rewriteTarget resolves .md links and images through ctx", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "guide.md" ? "/guide" : null),
    copyImage: (rel: string) => `/assets/${rel}`,
  };
  // External links and bare anchors are left unchanged.
  assert.equal(rewriteTarget("https://x.dev", "b.md", ctx), null);
  assert.equal(rewriteTarget("#frag", "b.md", ctx), null);
  // A sibling .md resolves to its route and keeps the anchor.
  assert.equal(rewriteTarget("guide.md#sec", "b.md", ctx), "/guide#sec");
  // An unmapped .md returns null so the caller leaves it verbatim.
  assert.equal(rewriteTarget("missing.md", "b.md", ctx), null);
  // A local image is copied through ctx.copyImage.
  assert.equal(rewriteTarget("img.png", "b.md", ctx), "/assets/img.png");
  // A target that escapes the corpus root is refused.
  assert.equal(rewriteTarget("../../x.md", "b.md", ctx), null);
});

test("rewriteTarget routes a URL under a selfUrlPrefixes entry through resolveRoute", () => {
  const routes = new Set(["", "FAQ", "requirements"]);
  const seen: string[] = [];
  const ctx = {
    resolveMd: () => null,
    copyImage: () => null,
    selfUrlPrefixes: [
      "https://coder.com/docs/code-server",
      "https://coder.com/docs/code-server/latest/",
      "https://coder.com/docs/code-server/main",
    ],
    resolveRoute: (route: string, url: string) => {
      seen.push(url);
      return routes.has(route) ? `/code-server${route ? `/${route}` : ""}` : null;
    },
  };
  const at = (target: string) => rewriteTarget(target, "README.md", ctx);
  // The longest prefix wins, so /latest/ is never read as a page named "latest".
  assert.equal(
    at("https://coder.com/docs/code-server/latest/requirements"),
    "/code-server/requirements",
  );
  assert.equal(
    at("https://coder.com/docs/code-server/latest/FAQ#how-does-the-config-file-work"),
    "/code-server/FAQ#how-does-the-config-file-work",
  );
  assert.equal(at("https://coder.com/docs/code-server/latest"), "/code-server");
  assert.equal(at("https://coder.com/docs/code-server/main/FAQ/"), "/code-server/FAQ");
  assert.equal(at("https://coder.com/docs/code-server/FAQ?x=1"), "/code-server/FAQ");
  assert.equal(at("https://coder.com/docs/code-server"), "/code-server");
  // A route the source does not have is left alone, after resolveRoute has seen it.
  assert.equal(at("https://coder.com/docs/code-server/latest/gone"), null);
  assert.equal(seen.at(-1), "https://coder.com/docs/code-server/latest/gone");
  // Only a whole path segment matches: these are not under any prefix.
  seen.length = 0;
  assert.equal(at("https://coder.com/docs/code-server-other/x"), null);
  assert.equal(at("https://coder.com/docs/coder/install"), null);
  assert.equal(at("http://coder.com/docs/code-server/FAQ"), null);
  assert.deepEqual(seen, []);
});

test("rewriteTarget treats videos as copied assets and drops a query string", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "guide.md" ? "/guide" : null),
    copyImage: (rel: string) => `/assets/${rel}`,
  };
  // The corpus writes screencasts as GitHub raw links: a relative path with a
  // `?raw=true` query. The query is dropped and the file is copied like an image.
  assert.equal(
    rewriteTarget("../images/demo.mp4?raw=true", "admin/page.md", ctx),
    "/assets/images/demo.mp4",
  );
  assert.equal(rewriteTarget("clip.webm", "b.md", ctx), "/assets/clip.webm");
  // A query on a document link is dropped too; the anchor survives.
  assert.equal(rewriteTarget("guide.md?plain=1#sec", "b.md", ctx), "/guide#sec");
  // A bare query is not a target.
  assert.equal(rewriteTarget("?raw=true", "b.md", ctx), null);
});

test("rewriteTarget uses the remote image base when configured", () => {
  const ctx = {
    imageRemote: "https://cdn.example/img",
    resolveMd: () => null,
    copyImage: () => null,
  };
  assert.equal(rewriteTarget("shot.png", "b.md", ctx), "https://cdn.example/img/shot.png");
});

test("rewriteTarget points source-tree links at GitHub via ctx.sourceLink", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: () => null,
    copyImage: () => null,
    sourceLink: (repoRel: string) => `https://gh/${repoRel}`,
  };
  // A non-image target that escapes docs/ is handed to sourceLink.
  assert.equal(rewriteTarget("../../coderd", "install/x.md", ctx), "https://gh/coderd");
  // The anchor survives the rewrite.
  assert.equal(
    rewriteTarget("../../coderd/database#schema", "install/x.md", ctx),
    "https://gh/coderd/database#schema",
  );
  // Images that escape docs/ are not rewritten (they would need bundling).
  assert.equal(rewriteTarget("../../logo.png", "install/x.md", ctx), null);
  // With no sourceLink in ctx, an escaping target is left unchanged.
  assert.equal(
    rewriteTarget("../../coderd", "install/x.md", {
      imageRemote: "",
      resolveMd: () => null,
      copyImage: () => null,
    }),
    null,
  );
});

test("rewriteContent rewrites markdown links and html attrs, skips fences", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "b.md" ? "/b" : null),
    copyImage: () => null,
  };
  assert.equal(rewriteContent("see [x](b.md)", "a.md", ctx), "see [x](/b)");
  assert.equal(rewriteContent('<a href="b.md">x</a>', "a.md", ctx), '<a href="/b">x</a>');
  // Links inside fenced code are left verbatim.
  assert.equal(rewriteContent("```\n[x](b.md)\n```", "a.md", ctx), "```\n[x](b.md)\n```");
  // A fence nested in a blockquote is code too: its link text is not rewritten.
  assert.equal(
    rewriteContent("> ```\n> see [x](b.md)\n> ```", "a.md", ctx),
    "> ```\n> see [x](b.md)\n> ```",
  );
  // A link inside an inline code span is left verbatim (not rewritten), so a
  // Markdown example that shows `[x](b.md)` is not turned into a live route.
  assert.equal(rewriteContent("see `[x](b.md)` inline", "a.md", ctx), "see `[x](b.md)` inline");
  // An href inside an inline code span is left verbatim too.
  assert.equal(
    rewriteContent('write `<a href="b.md">` here', "a.md", ctx),
    'write `<a href="b.md">` here',
  );
  // A plain blockquote (no fence) is prose, so its link is still rewritten.
  assert.equal(rewriteContent("> see [x](b.md)", "a.md", ctx), "> see [x](/b)");
});

test("rewriteContent rewrites reference-style link definitions", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "b.md" ? "/b" : null),
    copyImage: (rel: string) => `/assets/${rel}`,
  };
  // A .md destination resolves to its route; an image copies through ctx.copyImage.
  assert.equal(rewriteContent("[guide]: ./b.md", "a.md", ctx), "[guide]: /b");
  assert.equal(
    rewriteContent("[shot]: ../images/x.png", "sub/a.md", ctx),
    "[shot]: /assets/images/x.png",
  );
  // A title after the destination survives, and an anchor is kept.
  assert.equal(rewriteContent('[guide]: b.md "Guide"', "a.md", ctx), '[guide]: /b "Guide"');
  assert.equal(rewriteContent("[guide]: b.md#sec", "a.md", ctx), "[guide]: /b#sec");
  // An angle-bracket destination is unwrapped, rewritten, and rewrapped.
  assert.equal(rewriteContent("[guide]: <./b.md>", "a.md", ctx), "[guide]: </b>");
  // A footnote definition is prose, not a link definition: left verbatim.
  assert.equal(
    rewriteContent("[^1]: see b.md for details", "a.md", ctx),
    "[^1]: see b.md for details",
  );
});

test("rewriteContent routes reference definitions through the resolvers so dead links surface", () => {
  // The sync's resolveMd/copyImage record strict-mode issues; a definition that
  // skipped them shipped a broken link past validation with no issue at all.
  const seen: string[] = [];
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => {
      seen.push(rel);
      return null;
    },
    copyImage: (rel: string) => {
      seen.push(rel);
      return null;
    },
  };
  assert.equal(rewriteContent("[dead]: ./missing.md", "a.md", ctx), "[dead]: ./missing.md");
  assert.equal(rewriteContent("[gone]: images/x.png", "a.md", ctx), "[gone]: images/x.png");
  assert.deepEqual(seen, ["missing.md", "images/x.png"]);
});

test("rewriteContent rewrites angle-bracket inline destinations", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "file name.md" ? "/file-name" : null),
    copyImage: (rel: string) => `/assets/${rel}`,
  };
  // The bracketed form exists for destinations with spaces, which the plain
  // ](…) matcher cannot span.
  assert.equal(rewriteContent("[x](<./file name.md>)", "a.md", ctx), "[x](</file-name>)");
  assert.equal(
    rewriteContent("![shot](<./img dir/x.png>)", "a.md", ctx),
    "![shot](</assets/img dir/x.png>)",
  );
  // A title after the destination survives.
  assert.equal(rewriteContent('[x](<./file name.md> "T")', "a.md", ctx), '[x](</file-name> "T")');
  // An unresolvable destination is left verbatim.
  assert.equal(rewriteContent("[x](<./other.md>)", "a.md", ctx), "[x](<./other.md>)");
});

test("rewriteContent does not reprocess a rewritten angle-bracket destination", () => {
  // Without (?!<) on the plain ](…) matcher, the "](<href>)" the angle replacer
  // just emitted is scanned again with the "<>" inside the target. A sourceLink
  // href carrying ".md#anchor" then splits as rawPath "<https…guide.md", which
  // ends in ".md" and re-enters resolveMd as garbage — a spurious strict issue.
  const seen: string[] = [];
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => {
      seen.push(rel);
      return null;
    },
    copyImage: () => null,
    sourceLink: (repoRel: string) => `https://github.com/coder/coder/blob/main/${repoRel}`,
  };
  assert.equal(
    rewriteContent("[x](<../guide.md#install>)", "a.md", ctx),
    "[x](<https://github.com/coder/coder/blob/main/guide.md#install>)",
  );
  assert.deepEqual(seen, []);
});

test("rewriteContent rewrites unquoted src/href attribute values", () => {
  const ctx = {
    imageRemote: "",
    resolveMd: (rel: string) => (rel === "b.md" ? "/b" : null),
    copyImage: (rel: string) => `/assets/${rel}`,
  };
  // Unquoted values are rewritten and emitted quoted (the .mdx-safe form).
  assert.equal(
    rewriteContent("<img src=images/x.png>", "a.md", ctx),
    '<img src="/assets/images/x.png">',
  );
  assert.equal(rewriteContent("<a href=b.md>x</a>", "a.md", ctx), '<a href="/b">x</a>');
  // The value ends at whitespace, so a following attribute is untouched.
  assert.equal(
    rewriteContent('<img src=images/x.png alt="y">', "a.md", ctx),
    '<img src="/assets/images/x.png" alt="y">',
  );
  // Quoted values still go through the quoted matcher, keeping their quote style.
  assert.equal(rewriteContent("<a href='b.md'>x</a>", "a.md", ctx), "<a href='/b'>x</a>");
});

test("scanHtmlContent treats <plaintext> as raw text that never closes, like the div scanner", () => {
  // The two tokenizers once diverged here: the div scanner bailed on
  // `<plaintext>` (raw text to EOF, no end tag exists) while this scan let it
  // pass as an ordinary element. parse5 never leaves the PLAINTEXT state, so
  // `</plaintext>` is content and the rest of the page is swallowed: report it
  // as an unclosed raw-text element from the shared vocabulary.
  assert.deepEqual(
    scanHtmlContent("# T\n\n<plaintext>\nx\n</plaintext>\nAfter.\n").unclosedRawText,
    {
      tag: "plaintext",
      line: 3,
    },
  );
  // A stray close tag outside any raw-text body is inert, as for every element.
  assert.equal(scanHtmlContent("</plaintext>\n").unclosedRawText, null);
  // The div scanner agrees: the enclosing block can never close again.
  assert.equal(divDelta("<plaintext></div>"), Number.POSITIVE_INFINITY);
});

test("findIncludeDirectives finds a standalone include line and its indentation", () => {
  const md =
    "# Page\n\n<include>shared/cli.md</include>\n\n1. Step\n\n   <include> ./steps.md </include>\n";
  assert.deepEqual(findIncludeDirectives(md), [
    { index: 2, indent: "", target: "shared/cli.md" },
    { index: 6, indent: "   ", target: "./steps.md" },
  ]);
});

test("findIncludeDirectives skips fenced code, comments, and lines before `from`", () => {
  const md = [
    "<include>fm.md</include>",
    "```md",
    "<include>fenced.md</include>",
    "```",
    "<!-- <include>commented.md</include> -->",
    "<!--",
    "<include>in-block-comment.md</include>",
    "-->",
    "<include>real.md</include>",
  ].join("\n");
  assert.deepEqual(findIncludeDirectives(md, 1), [{ index: 8, indent: "", target: "real.md" }]);
});

test("findIncludeDirectives leaves any other include shape to the HTML scan", () => {
  for (const md of [
    "Text <include>a.md</include>",
    "<include cwd>a.md</include>",
    "<Include>a.md</Include>",
    "<include>a.md</include> trailing",
    "<include>\na.md\n</include>",
  ]) {
    assert.deepEqual(findIncludeDirectives(md), [], md);
  }
});

// Pathological single-line inputs. Each size makes a quadratic scan take
// several seconds, while a linear one finishes in milliseconds, so a generous
// bound separates the two without being sensitive to a slow machine.
const LINEAR_BUDGET_MS = 1500;

function elapsed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

const NO_LINKS = { resolveMd: () => null, copyImage: () => null };

test("scanHtmlContent stays linear on a long line of unterminated tag openers", () => {
  for (const unit of ["<a ", "<hr ", '<br "']) {
    const line = unit.repeat(40_000);
    assert.ok(elapsed(() => scanHtmlContent(line)) < LINEAR_BUDGET_MS, unit);
  }
  assert.deepEqual(scanHtmlContent("<a ".repeat(40_000)).unterminatedTag, { tag: "a", line: 1 });
});

test("scanHtmlContent stays linear on many code spans and raw-text elements on one line", () => {
  for (const line of [
    "`a` ".repeat(40_000),
    "` a ".repeat(40_000),
    "<script></script>".repeat(15_000),
    "<script>x</script ".repeat(15_000),
    "<include>".repeat(20_000),
  ]) {
    assert.ok(elapsed(() => scanHtmlContent(line)) < LINEAR_BUDGET_MS, line.slice(0, 20));
  }
  assert.equal(scanHtmlContent("<script></script>".repeat(15_000)).unclosedRawText, null);
});

test("scanHtmlContent keeps reading real markup after a long line of code spans", () => {
  const scan = scanHtmlContent(`${"`a` ".repeat(20_000)}<script>\n`);
  assert.deepEqual(scan.unclosedRawText, { tag: "script", line: 1 });
});

test("selfCloseVoidElements stays linear on whitespace and quote runs inside a void tag", () => {
  for (const md of [
    `<hr${" ".repeat(120_000)}"x>`,
    `<br${" ".repeat(120_000)}x`,
    '<img alt="'.repeat(30_000) + ">",
    "<br ".repeat(30_000),
  ]) {
    assert.ok(elapsed(() => selfCloseVoidElements(md)) < LINEAR_BUDGET_MS, md.slice(0, 20));
  }
});

test("selfCloseVoidElements closes voids the way the corpus writes them", () => {
  assert.equal(selfCloseVoidElements("<br>"), "<br />");
  assert.equal(selfCloseVoidElements("<br   >"), "<br />");
  assert.equal(
    selfCloseVoidElements('<img src="a.png" alt="it\'s > ok">'),
    '<img src="a.png" alt="it\'s > ok" />',
  );
  assert.equal(selfCloseVoidElements('<img src="a.png" />'), '<img src="a.png" />');
  assert.equal(selfCloseVoidElements("<br/>x<hr>"), "<br/>x<hr />");
  assert.equal(selfCloseVoidElements("`<br>` and <BR>"), "`<br>` and <BR />");
  assert.equal(selfCloseVoidElements("<brx>"), "<brx>");
});

test("rewriteContent stays linear on a long line of link openers", () => {
  for (const md of ["](".repeat(50_000), "![](".repeat(40_000), '](a "'.repeat(40_000)]) {
    assert.ok(
      elapsed(() => rewriteContent(md, "a.md", NO_LINKS)) < LINEAR_BUDGET_MS,
      md.slice(0, 8),
    );
  }
});

test("rewriteContent still rewrites inline link targets, with or without a title", () => {
  const ctx = {
    resolveMd: (rel: string) => `/${rel.replace(/\.md$/, "")}`,
    copyImage: (rel: string) => `/${rel}`,
  };
  const md =
    'A [b](./b.md), [c](c.md "Title"), ![i](img/x.png) and [u](https://x.dev/a.md) [d]( d.md).';
  assert.equal(
    rewriteContent(md, "a.md", ctx),
    'A [b](/b), [c](/c "Title"), ![i](/img/x.png) and [u](https://x.dev/a.md) [d]( d.md).',
  );
  assert.equal(rewriteContent("](x y [b](./b.md)", "a.md", ctx), "](x y [b](/b)");
});

test("scanHtmlContent reads real markup after a code span the per-line pairing gets wrong", () => {
  // The first backtick pairs with the one opening line 2, so the parser sees a
  // real <script> there, not code.
  assert.deepEqual(scanHtmlContent("`\n`<script>`").unclosedRawText, {
    tag: "script",
    line: 2,
  });
  assert.deepEqual(scanHtmlContent("text `a\nb` <script>").unclosedRawText, {
    tag: "script",
    line: 2,
  });
  const summaries = scanHtmlContent(`\`\n\`${"<summary>".repeat(2000)}\``);
  assert.equal(summaries.maxNestingDepth, 2000);
});

test("scanHtmlContent still hides tags inside code spans, single-line or multi-line", () => {
  for (const md of [
    "use `<script>` here",
    "`a\nb` and `<script>`",
    "Don't use ` alone.\n\nThen `<script>` in a later paragraph.",
    "stray ` here\n```\n<script>\n```\n`<script>`",
  ]) {
    assert.equal(scanHtmlContent(md).unclosedRawText, null, md);
  }
});

test("scanHtmlContent scans a multi-line code span's lines as markup rather than trust the pairing", () => {
  assert.deepEqual(scanHtmlContent("``a <script>\nb`` and more").unclosedRawText, {
    tag: "script",
    line: 1,
  });
});

test("scanHtmlContent stays linear on a paragraph of lines each holding an unpaired backtick run", () => {
  const md = Array.from({ length: 3000 }, (_, i) => `${"`".repeat((i % 40) + 1)} text`).join("\n");
  assert.ok(elapsed(() => scanHtmlContent(md)) < LINEAR_BUDGET_MS);
});

const DEEP_DIVS = "<div>".repeat(150);

test("scanHtmlContent does not let an escaped backtick pair with a later line", () => {
  // The parser reads "\`" as a literal backtick, so line 2 pairs its own single
  // backticks and the divs between the double runs are real HTML.
  const md = `\\\`\n\` x \`\` y \` ${DEEP_DIVS} \`\``;
  assert.equal(scanHtmlContent(md).maxNestingDepth, 150);
});

test("scanHtmlContent does not let an escaped backtick open a span on its own line", () => {
  assert.equal(scanHtmlContent(`\\\` ${DEEP_DIVS} \``).maxNestingDepth, 150);
});

test("scanHtmlContent pairs code spans around a properly escaped backtick as the parser does", () => {
  for (const md of ["a \\` and `<script>`", "a \\``<script>`", "a \\\\`<script>`"]) {
    assert.equal(scanHtmlContent(md).unclosedRawText, null, md);
  }
  assert.deepEqual(scanHtmlContent("a \\`<script>`").unclosedRawText, { tag: "script", line: 1 });
});

test("scanHtmlContent does not pair a backtick across a line that may start a new block", () => {
  for (const start of ["# ", "> ", "- ", "* ", "1. ", "<p>"]) {
    const md = `a \`\n${start}\` x \`\` y \` ${DEEP_DIVS} \`\``;
    assert.ok(scanHtmlContent(md).maxNestingDepth >= 150, start);
  }
  assert.equal(
    scanHtmlContent(`# a \`\n\` x \`\` y \` ${DEEP_DIVS} \`\``).maxNestingDepth,
    150,
    "heading",
  );
});

test("scanHtmlContent scans the rest of a paragraph whose span pairing is ambiguous, then resumes", () => {
  assert.deepEqual(scanHtmlContent("a `\n> b ` and `<script>`").unclosedRawText, {
    tag: "script",
    line: 2,
  });
  assert.equal(scanHtmlContent("a `\n> b `\n\n`<script>`").unclosedRawText, null);
  assert.equal(scanHtmlContent("a `\n> b `\n```\nx\n```\n`<script>`").unclosedRawText, null);
});

test("scanHtmlContent counts nesting inside a raw-text body a code span may have hidden", () => {
  for (const md of [
    `a \`\n> \`<script>\` ${DEEP_DIVS} </script>`,
    `a \`\n> \`<textarea>\`\n${DEEP_DIVS}\n</textarea>`,
    `a \`x <script>\nb\` ${DEEP_DIVS} </script>`,
    `a \`x\n<style> b\` ${DEEP_DIVS} </style>`,
    `a \`\n> \`<a title="\` ${DEEP_DIVS} ">`,
    `a \`\n> \`<a title="\`\n${DEEP_DIVS}\n">`,
    `x \`y\n<a title="\` ${DEEP_DIVS} ">`,
  ]) {
    const scan = scanHtmlContent(md);
    assert.ok(scan.maxNestingDepth >= 150, md.slice(0, 24));
  }
  const closes = "</div>".repeat(150);
  const afterBody = scanHtmlContent(
    `${DEEP_DIVS}\n\na \`\n> \`<script>\` ${closes} </script> ${DEEP_DIVS}`,
  );
  assert.ok(afterBody.maxNestingDepth >= 300);
  assert.equal(scanHtmlContent(`<script>${DEEP_DIVS}</script>`).maxNestingDepth, 0);
});

test("scanHtmlContent still hides code after a code span that legitimately spans lines", () => {
  for (const md of [
    "Run `coder\nserver` with `<script>` set.",
    "- Run `coder\n  server` with `<script>` set.",
    "Run ``coder `x`\nserver`` with `<script>` set.",
  ]) {
    assert.equal(scanHtmlContent(md).unclosedRawText, null, md);
  }
});

test("scanHtmlContent reads markup after an unterminated backtick run", () => {
  assert.equal(scanHtmlContent(`a \`\` b ${DEEP_DIVS}`).maxNestingDepth, 150);
  assert.equal(scanHtmlContent(`a \`\` b\n${DEEP_DIVS}\nc \``).maxNestingDepth, 150);
  assert.equal(scanHtmlContent("a `` b\n\n`<script>`").unclosedRawText, null);
});

test("scanHtmlContent stays linear on escaped backticks and ambiguous paragraphs", () => {
  for (const md of [
    "\\`".repeat(60_000),
    "\\\\\\`".repeat(40_000),
    Array.from({ length: 3000 }, (_, i) => (i % 2 ? "> ` x" : "` y")).join("\n"),
    `a \`\n> <script>${"<a ".repeat(40_000)}</script>`,
    `a \`\n> <a title="${"<b ".repeat(40_000)}">`,
    Array.from({ length: 3000 }, (_, i) => `${"`".repeat((i % 40) + 1)} - x`).join("\n- "),
  ]) {
    assert.ok(elapsed(() => scanHtmlContent(md)) < LINEAR_BUDGET_MS, md.slice(0, 12));
  }
});

test("scanMarkdownNesting measures blockquote and list nesting outside code", () => {
  assert.deepEqual(scanMarkdownNesting("plain\n\n> a\n> > b\n"), { maxDepth: 2, line: 4 });
  assert.deepEqual(scanMarkdownNesting("- a\n  - b\n    - c\n"), { maxDepth: 3, line: 3 });
  assert.deepEqual(scanMarkdownNesting("- - - - x"), { maxDepth: 4, line: 1 });
  assert.deepEqual(scanMarkdownNesting("1. a\n   1) b\n"), { maxDepth: 2, line: 2 });
  assert.deepEqual(scanMarkdownNesting(`${">".repeat(1000)} x`), { maxDepth: 1000, line: 1 });
  assert.deepEqual(scanMarkdownNesting("a\n"), { maxDepth: 0, line: 0 });
});

test("scanMarkdownNesting ignores fenced code, HTML blocks, and thematic breaks", () => {
  assert.equal(scanMarkdownNesting("```\n> > > > x\n- - - - y\n```\n").maxDepth, 0);
  assert.equal(scanMarkdownNesting("<div>\n> > > > x\n</div>\n").maxDepth, 0);
  assert.equal(scanMarkdownNesting("* * * * *\n- - -\n___\n").maxDepth, 0);
  assert.equal(scanMarkdownNesting("2 > 1 and a-b\n-1 degrees\n").maxDepth, 0);
});

test("scanMarkdownNesting stays linear on a long line of container markers", () => {
  for (const md of ["> ".repeat(100_000), "- ".repeat(100_000), "1. ".repeat(60_000)]) {
    assert.ok(elapsed(() => scanMarkdownNesting(md)) < LINEAR_BUDGET_MS, md.slice(0, 6));
  }
});

test("headingIds refuses a body nested past the cap instead of parsing it", () => {
  const nested = (depth: number) => `${">".repeat(depth)} deep\n\n## Heading\n`;
  assert.equal(headingIds(nested(MAX_MARKDOWN_NESTING_DEPTH)).length, 1);
  assert.throws(() => headingIds(nested(MAX_MARKDOWN_NESTING_DEPTH + 1)), /nested 101 levels/);
});

test("headingIds gives each heading the id the synced page renders with", () => {
  assert.deepEqual(
    headingIds(
      [
        "```md",
        "## In a fence",
        "```",
        "",
        "<div>",
        "## In an HTML block",
        "</div>",
        "",
        "## Use `coder` with [links](./x.md) ##",
        "### An _emphasis_ heading",
        "   ## Indented",
        "## Use <kbd>Ctrl</kbd> keys",
        "## Step 1: Install",
        "## Intro",
        "## Intro",
        "## __next data",
      ].join("\n"),
    ),
    [
      { line: 8, depth: 2, id: "use-coder-with-links" },
      { line: 9, depth: 3, id: "an-emphasis-heading" },
      { line: 10, depth: 2, id: "indented" },
      { line: 11, depth: 2, id: "use-ctrl-keys" },
      { line: 12, depth: 2, id: "step-1-install" },
      { line: 13, depth: 2, id: "intro" },
      { line: 14, depth: 2, id: "intro-1" },
      { line: 15, depth: 2, id: "user-content-__next-data" },
    ],
  );
});
