import assert from "node:assert/strict";
import { test } from "node:test";

import type { HastNode } from "./rehype-sanitize-coder-docs.js";
import { rehypeSafeCodeLanguage } from "./rehype-safe-code-language.js";

const pre = (classes: unknown): HastNode => ({
  type: "element",
  tagName: "pre",
  properties: {},
  children: [
    {
      type: "element",
      tagName: "code",
      properties: { className: classes },
      children: [{ type: "text", value: "x" }],
    },
  ],
});

function languageOf(classes: unknown): unknown {
  const tree: HastNode = { type: "root", children: [pre(classes)] };
  rehypeSafeCodeLanguage()(tree);
  return tree.children?.[0]?.children?.[0]?.properties?.className;
}

test("a fence language that names an inherited object key falls back to text", () => {
  for (const lang of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    assert.deepEqual(languageOf([`language-${lang}`]), ["language-text"], lang);
  }
});

test("a fence language that is not a plain grammar name falls back to text", () => {
  for (const lang of ["Js", "a b", "x/y", "a_b", "<svg>", ""]) {
    assert.deepEqual(languageOf([`language-${lang}`]), ["language-text"], JSON.stringify(lang));
  }
});

test("the languages the corpus writes are left alone", () => {
  for (const lang of [
    "go",
    "bash",
    "yaml",
    "c++",
    "c#",
    "objective-c",
    "vue-html",
    "f#",
    "x86asm",
  ]) {
    assert.deepEqual(languageOf([`language-${lang}`]), [`language-${lang}`], lang);
  }
});

test("only the language class changes, and only on a code element directly inside a pre", () => {
  assert.deepEqual(languageOf(["wide", "language-constructor", "other"]), [
    "wide",
    "language-text",
    "other",
  ]);
  assert.equal(languageOf(undefined), undefined);
  assert.deepEqual(languageOf(["plain"]), ["plain"]);
});
