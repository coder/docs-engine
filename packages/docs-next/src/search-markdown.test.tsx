import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FORBIDDEN_ELEMENTS, corpusIndexTexts } from "../test/search-xss.js";
import { parseTableRecord, renderSearchMarkdown } from "./search-markdown.js";

async function mountMarkdown(t: TestContext, content: string): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(renderSearchMarkdown(content)));
  return container;
}

test("corpus hits render as text and no other element", async (t) => {
  const headBefore = document.head.innerHTML;
  for (const text of corpusIndexTexts()) {
    const container = await mountMarkdown(t, text);
    assert.equal(container.querySelector(FORBIDDEN_ELEMENTS), null, text);
    for (const element of container.querySelectorAll("*")) {
      assert.ok(["P", "SPAN"].includes(element.tagName), `${element.tagName} from ${text}`);
    }
    assert.match(container.textContent ?? "", /<|‹/);
  }
  assert.equal(document.head.innerHTML, headBefore, "nothing was hoisted into <head>");
});

test("raw HTML, with or without attributes, is text", async (t) => {
  const container = await mountMarkdown(
    t,
    '<mark onclick="x">a</mark> <iframe src="https://example.invalid/">',
  );
  assert.equal(container.querySelector("iframe"), null);
  assert.equal(container.querySelector("mark"), null);
  assert.match(container.textContent ?? "", /onclick="x"/);
});

test("inline code, bold and links keep rendering without raw HTML or images", async (t) => {
  const container = await mountMarkdown(
    t,
    "Run `coder login` **now** [docs](https://example.invalid/) ![x](https://example.invalid/x.png)",
  );
  assert.equal(container.querySelector("code")?.textContent, "coder login");
  assert.equal(container.querySelector("strong")?.textContent, "now");
  assert.equal(container.querySelector("a"), null);
  assert.equal(container.querySelector("img"), null);
});

test("parseTableRecord reads the row, and the header when its table has one", () => {
  assert.deepEqual(parseTableRecord("| A | B |\n| - | - |\n| 1 | a \\| b |"), {
    header: ["A", "B"],
    row: ["1", "a \\| b"],
  });
  assert.deepEqual(parseTableRecord("| 1 | 2 |\n| - | - |"), { row: ["1", "2"] });
});

test("parseTableRecord keeps a data row whose cells are all dashes", () => {
  assert.deepEqual(parseTableRecord("| A | B |\n| - | - |\n| - | --- |"), {
    header: ["A", "B"],
    row: ["-", "---"],
  });
  assert.deepEqual(parseTableRecord("| - | - |\n| - | - |"), { row: ["-", "-"] });
});
