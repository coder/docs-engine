import assert from "node:assert/strict";
import test from "node:test";
import { ExternalLinkMark } from "@coder/docs-ui";
import { renderToStaticMarkup } from "react-dom/server";
import { EditLink } from "./edit-link.js";

const SOURCE = "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md";

function pathDataOf(html: string): string[] {
  return [...html.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((match) => match[1] as string);
}

test("the edit link opens the page's source in a new tab, safely", () => {
  const html = renderToStaticMarkup(<EditLink href={SOURCE} />);
  const anchor = html.match(/<a [^>]*>/)?.[0] ?? "";
  assert.match(anchor, new RegExp(`href="${SOURCE.replace(/[.]/g, "\\.")}"`));
  assert.match(anchor, /target="_blank"/);
  assert.match(anchor, /rel="noopener noreferrer"/);
});

test("its accessible name says what it does and that it opens a new tab", () => {
  const html = renderToStaticMarkup(<EditLink href={SOURCE} />);
  const text = html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  assert.equal(text, "Edit this page (opens in a new tab)");
  assert.match(html, /<span class="sr-only"> \(opens in a new tab\)<\/span>/);
});

test("it carries the shared external mark, hidden from assistive technology", () => {
  const html = renderToStaticMarkup(<EditLink href={SOURCE} />);
  assert.equal(html.match(/<svg/g)?.length, 1);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);
  assert.deepEqual(pathDataOf(html), pathDataOf(renderToStaticMarkup(<ExternalLinkMark />)));
  assert.doesNotMatch(html, /style=|<script/);
});
