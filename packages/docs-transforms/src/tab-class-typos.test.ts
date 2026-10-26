import assert from "node:assert/strict";
import { test } from "node:test";

import { findTabClassTypos } from "./tab-class-typos.js";

test('a div opened with class="tab" is reported at its line in the file', () => {
  const content = [
    '<div class="tabs">',
    "",
    "### Linux",
    "",
    '<div class="tab">',
    "",
    "#### CLI",
    "",
    "</div>",
    "",
    "</div>",
  ].join("\n");
  assert.deepEqual(findTabClassTypos(content), [{ line: 5 }]);
});

test("a typo inside a larger HTML block is reported at its own line", () => {
  const content = [
    "Intro.",
    "",
    "<section>",
    "<p>x</p>",
    "<div class='callout tab'>",
    "</div>",
    "</section>",
  ].join("\n");
  assert.deepEqual(findTabClassTypos(content), [{ line: 5 }]);
});

test("only a div whose class list holds tab is reported, and never inside code", () => {
  const content = [
    '<div class="tabs">',
    "",
    '<div class="tabular">y</div>',
    "",
    '<span class="tab">z</span>',
    "",
    "</div>",
    "",
    "```html",
    '<div class="tab">',
    "```",
    "",
    'Write `<div class="tab">` and it stays a div.',
  ].join("\n");
  assert.deepEqual(findTabClassTypos(content), []);
});
