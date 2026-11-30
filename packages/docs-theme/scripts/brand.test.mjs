import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import postcss from "postcss";

const brand = postcss.parse(await readFile(new URL("../src/brand.css", import.meta.url), "utf8"));

const normalize = (selector) => selector.replace(/\s+/g, " ");

test("an API page's example figures are dark code windows like every other code block", () => {
  const backgrounds = [];
  brand.walkRules((rule) => {
    const selectors = rule.selectors.map(normalize);
    if (
      !selectors.includes(
        ".coder-api-page figure.shiki.bg-transparent:not(.not-fumadocs-codeblock *)",
      )
    ) {
      return;
    }
    rule.walkDecls("background-color", (decl) => backgrounds.push(decl.value));
  });
  assert.deepEqual(backgrounds, ["var(--docs-code-bg)"]);
});

test("the theme asks for no weight above Medium", () => {
  const heavy = [];
  brand.walkDecls("font-weight", (decl) => {
    if (Number(decl.value) > 500) heavy.push(`${decl.parent.selector}: ${decl.value}`);
  });
  assert.deepEqual(heavy, []);
});

const declarationsFor = (selector) => {
  const found = {};
  brand.walkRules((rule) => {
    if (!rule.selectors.map(normalize).includes(selector)) return;
    rule.walkDecls((decl) => {
      found[decl.prop] = decl.value;
    });
  });
  return found;
};

test("the API property filter shows one focus indicator, on its box and not its inner field", () => {
  const box = declarationsFor(".coder-api-page label:has(> input:focus-visible)");
  assert.equal(box.outline, "2px solid var(--color-fd-ring)");
  assert.equal(box["box-shadow"], "none");
  const field = declarationsFor(".coder-api-page label > input:focus-visible");
  assert.equal(field.outline, "none");
});

test("an API page's endpoint route wraps instead of scrolling", () => {
  const declared = {};
  brand.walkRules((rule) => {
    if (!rule.selectors.map(normalize).includes(".coder-api-page .not-prose > .flex-1.font-mono")) {
      return;
    }
    rule.walkDecls((decl) => {
      declared[decl.prop] = decl.value;
    });
  });
  assert.equal(declared["overflow-x"], "visible");
  assert.equal(declared["white-space"], "normal");
  assert.equal(declared["overflow-wrap"], "anywhere");
});

test("an API page's inline code wraps inside its container and keeps a full border on every line", () => {
  const declared = declarationsFor(".coder-api-page :not(pre) > code");
  assert.equal(declared["overflow-wrap"], "anywhere");
  assert.equal(declared["box-decoration-break"], "clone");
});
