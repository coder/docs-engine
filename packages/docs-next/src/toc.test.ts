import assert from "node:assert/strict";
import test from "node:test";
import type { TableOfContents } from "fumadocs-core/toc";
import { DEFAULT_TOC_DEPTH, pageToc } from "./toc.js";

// One heading per level, in document order, the way `rehypeToc` collects them
// (h1 is the page title and never appears). The h2s carry the step number
// `remarkSteps` attaches, so the test can see that entries pass through
// untouched rather than being rebuilt.
const toc: TableOfContents = [
  { title: "Install", url: "#install", depth: 2, _step: 1 },
  { title: "Linux", url: "#linux", depth: 3 },
  { title: "Debian", url: "#debian", depth: 4 },
  { title: "Bookworm", url: "#bookworm", depth: 5 },
  { title: "Backports", url: "#backports", depth: 6 },
  { title: "Configure", url: "#configure", depth: 2, _step: 2 },
  { title: "Flags", url: "#flags", depth: 3 },
  { title: "Next steps", url: "#next-steps", depth: 2 },
];

const urls = (items: TableOfContents) => items.map((item) => item.url);

test("the default keeps h2 and h3 and drops everything deeper", () => {
  assert.equal(DEFAULT_TOC_DEPTH, 3);
  assert.deepEqual(urls(pageToc(toc)), [
    "#install",
    "#linux",
    "#configure",
    "#flags",
    "#next-steps",
  ]);
});

test("a page's toc_depth raises the cap, and the cap is still a cap", () => {
  assert.deepEqual(urls(pageToc(toc, { maxDepth: 4 })), [
    "#install",
    "#linux",
    "#debian",
    "#configure",
    "#flags",
    "#next-steps",
  ]);
  assert.equal(pageToc(toc, { maxDepth: 6 }).length, toc.length, "6 admits every heading");
  assert.deepEqual(urls(pageToc(toc, { maxDepth: 2 })), ["#install", "#configure", "#next-steps"]);
});

test("an undefined maxDepth is the default, the way an absent frontmatter key arrives", () => {
  assert.deepEqual(pageToc(toc, { maxDepth: undefined }), pageToc(toc));
});

test("the kept entries are the original objects in the original order, and the input is untouched", () => {
  const before = [...toc];
  const kept = pageToc(toc);
  for (const item of kept) assert.ok(toc.includes(item), `${item.url} is the same object`);
  assert.equal(kept[0]?._step, 1, "a step number rides along");
  assert.equal(kept[2]?._step, 2);
  assert.deepEqual(toc, before, "the source array is not mutated");
  assert.notEqual(kept, toc, "a new array is returned even when nothing is dropped");
});

test("a TOC with nothing below the cap is returned whole, and an empty TOC stays empty", () => {
  const shallow = toc.filter((item) => item.depth <= 3);
  assert.deepEqual(pageToc(shallow), shallow);
  assert.deepEqual(pageToc([]), []);
});

test("a maxDepth below 2 or not an integer throws instead of emptying the list", () => {
  for (const bad of [Number.NaN, 1, 0, -1, 2.5, Number.POSITIVE_INFINITY]) {
    assert.throws(() => pageToc(toc, { maxDepth: bad }), RangeError, String(bad));
  }
  assert.doesNotThrow(() => pageToc(toc, { maxDepth: 2 }));
});
