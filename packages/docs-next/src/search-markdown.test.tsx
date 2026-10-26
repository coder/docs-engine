import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FORBIDDEN_ELEMENTS, highlightedIndexTexts } from "../test/search-xss.js";
import { renderSearchMarkdown } from "./search-markdown.js";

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

test("highlighted corpus hits render as text with a mark and no other element", async (t) => {
  const headBefore = document.head.innerHTML;
  for (const highlighted of highlightedIndexTexts("workspace")) {
    const container = await mountMarkdown(t, highlighted);
    assert.equal(container.querySelector(FORBIDDEN_ELEMENTS), null, highlighted);
    for (const element of container.querySelectorAll("*")) {
      assert.ok(["P", "SPAN"].includes(element.tagName), `${element.tagName} from ${highlighted}`);
    }
    const marks = container.querySelectorAll("span.text-fd-primary");
    assert.equal(marks.length, 1, highlighted);
    assert.equal(marks[0]?.textContent, "workspace");
    assert.match(container.textContent ?? "", /<|‹/);
  }
  assert.equal(document.head.innerHTML, headBefore, "nothing was hoisted into <head>");
});

test("a mark with attributes, and unpaired mark tags, are text", async (t) => {
  const container = await mountMarkdown(
    t,
    '<mark onclick="x">a</mark> </mark> <mark> b <mark>c</mark>\r\n<iframe src="https://example.invalid/">',
  );
  assert.equal(container.querySelector("iframe"), null);
  assert.equal(container.querySelectorAll("span.text-fd-primary").length, 1);
  assert.equal(container.querySelector("span.text-fd-primary")?.textContent, "c");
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
