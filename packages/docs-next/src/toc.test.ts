import assert from "node:assert/strict";
import test from "node:test";
import type { TableOfContents } from "fumadocs-core/toc";
import { HIDDEN_TOC_URLS, pageToc } from "./toc.js";

const toc: TableOfContents = [
  { title: "Requirements", url: "#requirements", depth: 2 },
  { title: "Integration patterns", url: "#integration-patterns", depth: 2 },
  { title: "Client authentication", url: "#client-authentication", depth: 3 },
  { title: "Next steps", url: "#next-steps", depth: 2 },
  { title: "Feedback", url: "#feedback", depth: 2 },
];

test("the trailing Next steps / Next up headings leave the table of contents", () => {
  const urls = pageToc(toc).map((item) => item.url);
  assert.deepEqual(urls, [
    "#requirements",
    "#integration-patterns",
    "#client-authentication",
    "#feedback",
  ]);
  assert.deepEqual(
    pageToc([{ title: "Next up", url: "#next-up", depth: 2 }]),
    [],
    "the Next up spelling is hidden too",
  );
});

test("only exact matches are hidden; a heading that merely starts with the slug stays", () => {
  const near = [{ title: "Next steps for admins", url: "#next-steps-for-admins", depth: 2 }];
  assert.deepEqual(pageToc(near), near);
  for (const url of HIDDEN_TOC_URLS) assert.match(url, /^#/, "hidden entries are fragment URLs");
});

test("a table of contents without hidden headings comes back unchanged and in order", () => {
  const plain = toc.filter((item) => item.url !== "#next-steps");
  assert.deepEqual(pageToc(plain), plain);
  assert.equal(pageToc([]).length, 0);
});
