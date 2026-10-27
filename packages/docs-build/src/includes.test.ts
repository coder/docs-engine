import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_EXPANDED_BYTES,
  MAX_EXPANDED_LINES,
  MAX_INCLUDE_DEPTH,
  expandIncludes,
} from "./includes.js";

const files = (entries: Record<string, string>) => new Map(Object.entries(entries));

test("an include line is replaced by the file's content", () => {
  const out = expandIncludes(
    "install/index.md",
    "# Install\n\n<include>../_includes/cli.md</include>\n\nAfter.\n",
    files({ "_includes/cli.md": "Run `curl`.\n" }),
  );
  assert.equal(out.content, "# Install\n\nRun `curl`.\n\nAfter.\n");
  assert.deepEqual(out.problems, []);
});

test("every output line maps back to the file and line it came from", () => {
  const out = expandIncludes(
    "page.md",
    "a\n<include>frag.md</include>\nb\n",
    files({ "frag.md": "x\ny\n" }),
  );
  assert.deepEqual(out.origins, [
    { file: "page.md", line: 1 },
    { file: "frag.md", line: 1 },
    { file: "frag.md", line: 2 },
    { file: "page.md", line: 3 },
    { file: "page.md", line: 4 },
  ]);
});

test("a page with no include is returned unchanged", () => {
  const md = "# Page\n\n```md\n<include>x.md</include>\n```\n";
  const out = expandIncludes("page.md", md, files({}));
  assert.equal(out.content, md);
  assert.deepEqual(out.problems, []);
});

test("includes nest, and an indented include indents the whole fragment", () => {
  const out = expandIncludes(
    "page.md",
    "1. First\n\n   <include>a.md</include>\n",
    files({ "a.md": "Line a.\n\n<include>b.md</include>\n", "b.md": "Line b.\n" }),
  );
  assert.equal(out.content, "1. First\n\n   Line a.\n\n   Line b.\n");
});

test("a fragment's frontmatter is dropped", () => {
  const out = expandIncludes(
    "page.md",
    "<include>frag.md</include>\n",
    files({ "frag.md": "---\ntitle: Fragment\n---\nBody.\n" }),
  );
  assert.equal(out.content, "Body.\n");
  assert.deepEqual(out.origins[0], { file: "frag.md", line: 4 });
});

test("a frontmatter-only fragment with no trailing newline emits nothing, and origins stay aligned", () => {
  const out = expandIncludes(
    "page.md",
    "Before.\n<include>frag.md</include>\nAfter.\n",
    files({ "frag.md": "---\ntitle: x\n---" }),
  );
  assert.equal(out.content, "Before.\nAfter.\n");
  assert.equal(out.origins.length, out.content.split("\n").length);
  assert.deepEqual(out.origins, [
    { file: "page.md", line: 1 },
    { file: "page.md", line: 3 },
    { file: "page.md", line: 4 },
  ]);
});

test("an include inside the page's own frontmatter is not expanded", () => {
  const md = "---\ndescription: <include>frag.md</include>\n---\n\nBody.\n";
  assert.equal(expandIncludes("page.md", md, files({ "frag.md": "x" })).content, md);
});

test("links and images in a fragment are rebased onto the including page", () => {
  const out = expandIncludes(
    "admin/users/index.md",
    "<include>../../_includes/cli.md</include>\n",
    files({
      "_includes/cli.md":
        "[cli](../reference/cli/index.md#flags) ![logo](../images/logo.svg) [here](./other.md) [ext](https://coder.com) [src](../../coderd/x.go)\n\n[r]: ../install/index.md\n",
    }),
  );
  assert.equal(
    out.content,
    "[cli](../../reference/cli/index.md#flags) ![logo](../../images/logo.svg) [here](../../_includes/other.md) [ext](https://coder.com) [src](../../../coderd/x.go)\n\n[r]: ../../install/index.md\n",
  );
});

test("a fragment in the same directory keeps its links byte for byte", () => {
  const frag = "[a](./b.md?x=1)\n";
  const out = expandIncludes(
    "dir/page.md",
    "<include>frag.md</include>\n",
    files({ "dir/frag.md": frag }),
  );
  assert.equal(out.content, frag);
});

test("unsafe include paths are refused and the line removed", () => {
  const cases: [string, RegExp][] = [
    ["../../../.env", /escapes docs\//],
    ["../../outside.md", /escapes docs\//],
    ["/etc/passwd", /relative/],
    ["/install/cli.md", /relative/],
    ["file:///etc/passwd", /relative/],
    ["C:\\docs\\a.md", /relative/],
    ["a\\..\\..\\b.md", /relative/],
    ["", /empty/],
    ["notes.txt", /\.md/],
    ["cli.md#flags", /\.md/],
    ["missing.md", /no such file/],
  ];
  for (const [target, reason] of cases) {
    const out = expandIncludes(
      "sub/page.md",
      `Before.\n<include>${target}</include>\nAfter.\n`,
      files({ "sub/cli.md": "x", "outside.md": "y" }),
    );
    assert.equal(out.content, "Before.\n\nAfter.\n", target);
    assert.equal(out.problems.length, 1, target);
    const [p] = out.problems;
    assert.equal(p?.file, "sub/page.md");
    assert.equal(p?.line, 2);
    assert.equal(p?.target, target);
    assert.match(p?.reason ?? "", reason, target);
  }
});

test("a cycle is reported with its chain and expansion stops", () => {
  const out = expandIncludes(
    "page.md",
    "<include>a.md</include>\n",
    files({ "a.md": "A\n<include>b.md</include>\n", "b.md": "B\n<include>a.md</include>\n" }),
  );
  assert.equal(out.content, "A\nB\n\n");
  assert.deepEqual(out.problems, [
    {
      file: "b.md",
      line: 2,
      target: "a.md",
      reason: "include cycle: page.md -> a.md -> b.md -> a.md",
    },
  ]);
});

test("a page including itself is a cycle", () => {
  const out = expandIncludes("page.md", "<include>page.md</include>\n", files({ "page.md": "" }));
  assert.match(out.problems[0]?.reason ?? "", /cycle: page\.md -> page\.md/);
});

test("nesting deeper than the limit is refused", () => {
  const entries: Record<string, string> = {};
  for (let i = 0; i <= MAX_INCLUDE_DEPTH + 1; i++)
    entries[`f${i}.md`] = `${i}\n<include>f${i + 1}.md</include>\n`;
  const out = expandIncludes("page.md", "<include>f0.md</include>\n", files(entries));
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0]?.reason ?? "", new RegExp(`deeper than ${MAX_INCLUDE_DEPTH}`));
  assert.equal(out.problems[0]?.file, `f${MAX_INCLUDE_DEPTH - 1}.md`);
});

test("fan-out past the line budget is refused instead of amplifying without bound", () => {
  // Each file includes the next one 20 times; unbounded, 6 chained files
  // would grow the page to 20^6 lines and exhaust the call stack.
  const entries: Record<string, string> = {};
  const chainLength = 6;
  const repeats = 20;
  for (let i = 0; i < chainLength; i++) {
    entries[`f${i}.md`] = `<include>f${i + 1}.md</include>\n`.repeat(repeats);
  }
  entries[`f${chainLength}.md`] = "leaf\n";
  const start = performance.now();
  const out = expandIncludes("page.md", "<include>f0.md</include>\n", files(entries));
  assert.ok(performance.now() - start < 2000);
  assert.equal(out.origins.length, out.content.split("\n").length);
  assert.ok(out.content.split("\n").length <= MAX_EXPANDED_LINES + 1);
  assert.ok(out.problems.some((p) => p.reason.includes("exceeds")));
});

test("a one-line fragment included many times is refused on the byte budget", () => {
  const fragment = `${"x".repeat(1024 * 1024)}\n`;
  const page = "<include>frag.md</include>\n".repeat(800);
  const out = expandIncludes("page.md", page, files({ "frag.md": fragment }));
  assert.ok(out.content.length <= MAX_EXPANDED_BYTES + 1024 * 1024);
  assert.equal(out.origins.length, out.content.split("\n").length);
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0]?.reason ?? "", /exceeds \d+ bytes/);
});

test("medium fragments that stay under the line budget still hit the byte budget", () => {
  const fragment = `${"y".repeat(500 * 1024)}\n`;
  const page = "<include>frag.md</include>\n".repeat(400);
  const out = expandIncludes("page.md", page, files({ "frag.md": fragment }));
  assert.ok(out.content.length < 2 * MAX_EXPANDED_BYTES);
  assert.ok(out.problems.some((p) => p.reason.includes("bytes")));
});

test("a page that stays under both budgets expands without a problem", () => {
  const fragment = `${"z".repeat(100 * 1024)}\n`;
  const page = "<include>frag.md</include>\n".repeat(20);
  const out = expandIncludes("page.md", page, files({ "frag.md": fragment }));
  assert.deepEqual(out.problems, []);
});

// A flags table, one short row per line, the shape that amplifies most under a long indent.
const flagRows = (count: number) =>
  Array.from({ length: count }, (_, i) => `| \`--flag-${i}\` | Sets option ${i}. |`).join("\n");

test("a long include indent is charged per line, so it cannot amplify past the byte budget", () => {
  const rows = 5_000;
  const indent = " ".repeat(2_000);
  const page = `# CLI\n\n1. Flags:\n\n${indent}<include>_includes/flags.md</include>\n`;
  const out = expandIncludes(
    "page.md",
    page,
    files({ "_includes/flags.md": `${flagRows(rows)}\n` }),
  );
  assert.deepEqual(
    out.problems.map(({ file, line, target }) => ({ file, line, target })),
    [{ file: "page.md", line: 5, target: "_includes/flags.md" }],
  );
  assert.match(out.problems[0]?.reason ?? "", new RegExp(`exceeds ${MAX_EXPANDED_BYTES} bytes`));
  assert.ok(Buffer.byteLength(out.content) <= MAX_EXPANDED_BYTES);
  assert.equal(out.origins.length, out.content.split("\n").length);
});

test("indentation is charged at every level of a nested include", () => {
  // Each level alone stays under the budget; only the sum of both indents crosses it.
  const indent = " ".repeat(1_100);
  const out = expandIncludes(
    "page.md",
    `- Flags:\n\n${indent}<include>_includes/mid.md</include>\n`,
    files({
      "_includes/mid.md": `${indent}<include>flags.md</include>\n`,
      "_includes/flags.md": `${flagRows(4_000)}\n`,
    }),
  );
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0]?.reason ?? "", /exceeds \d+ bytes/);
  assert.ok(Buffer.byteLength(out.content) <= MAX_EXPANDED_BYTES);
});

test("a normal list-item indent still expands every line under the budget", () => {
  const out = expandIncludes(
    "page.md",
    "1. Flags:\n\n   <include>_includes/flags.md</include>\n",
    files({ "_includes/flags.md": `${flagRows(5_000)}\n` }),
  );
  assert.deepEqual(out.problems, []);
  const lines = out.content.split("\n");
  assert.equal(lines[2], "   | `--flag-0` | Sets option 0. |");
  assert.equal(lines.length, 3 + 5_000);
});
