import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { INLINE_TOC_OPEN_LIMIT, InlineToc } from "./inline-toc.js";

const heading = (title: string, depth = 2) => ({
  title,
  url: `#${title.toLowerCase().replace(/\s+/g, "-")}`,
  depth,
});

test("a short list is an open, non-sticky details block under the title, hidden from xl up", () => {
  const html = renderToStaticMarkup(
    <InlineToc items={[heading("Roles"), heading("Groups", 3), heading("Next steps")]} />,
  );
  assert.match(html, /^<details data-inline-toc="" open="" class="[^"]*\bxl:hidden\b/);
  assert.doesNotMatch(html, /\bsticky\b|\bfixed\b/, "the list scrolls with the page");
  assert.match(html, /<summary[^>]*>On this page/, "labelled like the desktop TOC");
  // One entry per heading, in order, linking to the heading's anchor.
  const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(hrefs, ["#roles", "#groups", "#next-steps"]);
  // A deeper heading steps its text in past the shallowest level's padding;
  // the border every entry carries stays put.
  assert.match(html, /<a href="#roles" class="[^"]*\bborder-s\b[^"]*\bps-3\b/);
  assert.match(html, /<a href="#groups" class="[^"]*\bborder-s\b[^"]*\bps-6\b/);
  assert.doesNotMatch(html, /style=|<script/);
});

test("a long list starts collapsed", () => {
  const long = Array.from({ length: INLINE_TOC_OPEN_LIMIT + 1 }, (_, i) => heading(`Step ${i}`));
  assert.doesNotMatch(renderToStaticMarkup(<InlineToc items={long} />), /<details[^>]*\bopen=""/);
  const atLimit = long.slice(0, INLINE_TOC_OPEN_LIMIT);
  assert.match(renderToStaticMarkup(<InlineToc items={atLimit} />), /<details[^>]*\bopen=""/);
});

test("a page without headings gets no list at all", () => {
  assert.equal(renderToStaticMarkup(<InlineToc items={[]} />), "");
});

test("indentation is relative to the shallowest heading, so h3-only pages start flush", () => {
  const html = renderToStaticMarkup(
    <InlineToc items={[heading("Only", 3), heading("Deeper", 4), heading("Deepest", 6)]} />,
  );
  assert.match(html, /<a href="#only" class="[^"]*\bps-3\b/);
  assert.match(html, /<a href="#deeper" class="[^"]*\bps-6\b/);
  assert.match(html, /<a href="#deepest" class="[^"]*\bps-12\b/);
});
