import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { returnFocusTo } from "./return-focus.js";

function button(t: TestContext, text: string, attrs: Record<string, string> = {}) {
  const element = document.createElement("button");
  element.textContent = text;
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.getClientRects = () => [{}] as unknown as DOMRectList;
  document.body.append(element);
  t.after(() => element.remove());
  return element;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("focuses the target while it is still on the page", (t) => {
  const target = button(t, "Search");
  returnFocusTo(target);
  assert.equal(document.activeElement, target);
});

test("focuses the element that replaced a target a navigation re-rendered", async (t) => {
  const target = button(t, "Search", { "aria-label": "Open Search" });
  returnFocusTo(target, { timeoutMs: 1000 });
  target.remove();
  button(t, "Other", { "aria-label": "Open Search" });
  const replacement = button(t, "Search", { "aria-label": "Open Search" });
  await flush();
  assert.equal(document.activeElement, replacement);
});

test("prefers a replacement with the same id", async (t) => {
  const target = button(t, "Search", { id: "search-trigger" });
  returnFocusTo(target, { timeoutMs: 1000 });
  target.remove();
  const replacement = button(t, "Renamed", { id: "search-trigger" });
  await flush();
  assert.equal(document.activeElement, replacement);
});

test("does not take focus back once the reader has moved it", async (t) => {
  const target = button(t, "Search");
  const elsewhere = button(t, "Elsewhere");
  returnFocusTo(target, { timeoutMs: 1000 });
  elsewhere.focus();
  target.remove();
  button(t, "Search");
  await flush();
  assert.equal(document.activeElement, elsewhere);
});
