import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PageHeader } from "./page-header.js";

const MARKDOWN_URL = "/beta-docs/@2.36/admin/users.md";

test("the description and the actions share one row that can wrap", () => {
  const html = renderToStaticMarkup(
    <PageHeader description="Manage the people on your deployment." markdownUrl={MARKDOWN_URL} />,
  );
  // One flex row that wraps: the description first, the actions after it and
  // pushed to the right edge, so the body starts higher than with a second row.
  assert.match(html, /^<div class="[^"]*\bflex\b[^"]*\bflex-wrap\b[^"]*\bborder-b\b/);
  const description = html.indexOf("Manage the people on your deployment.");
  const actions = html.indexOf("Copy Markdown");
  assert.ok(description > 0 && actions > description, "description precedes the actions");
  assert.match(
    html,
    /<p class="[^"]*\bmb-0\b[^"]*\bbasis-full\b[^"]*\blg:flex-1\b/,
    "the description owns the row below desktop and flexes beside the actions from desktop up",
  );
  assert.match(
    html,
    /<div class="[^"]*\bshrink-0\b[^"]*\blg:ml-auto\b/,
    "the actions sit beneath the description below desktop and at the right edge from desktop up",
  );
  assert.doesNotMatch(html, /class="[^"]*\sml-auto\b/, "never right-aligned below desktop");
  assert.doesNotMatch(html, /style=|<script/);
});

test("a page without a description keeps its actions at the right edge on desktop", () => {
  const html = renderToStaticMarkup(<PageHeader markdownUrl={MARKDOWN_URL} />);
  assert.doesNotMatch(html, /<p\b/, "no empty description paragraph");
  assert.match(html, /Copy Markdown/);
  assert.match(html, /\blg:ml-auto\b/);
});

test("pageActions: false renders the description alone, as fumadocs styles it", () => {
  const html = renderToStaticMarkup(
    <PageHeader description="Air-gapped." markdownUrl={MARKDOWN_URL} options={false} />,
  );
  assert.match(html, /^<p class="mb-8 text-lg text-fd-muted-foreground">Air-gapped\.<\/p>$/);
  assert.doesNotMatch(html, /Copy Markdown|flex-wrap/);
});
