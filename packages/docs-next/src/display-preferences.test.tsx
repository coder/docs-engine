import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { renderToFragment } from "../test/dom.js";
import { DisplayPreferencesScript } from "./display-preferences.js";

const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

afterEach(() => {
  if (storageDescriptor) Object.defineProperty(globalThis, "localStorage", storageDescriptor);
  localStorage.clear();
  document.documentElement.removeAttribute("data-contrast");
  document.documentElement.removeAttribute("data-motion");
});

// Runs the rendered inline script against the jsdom document, as the browser does before first paint.
function runRenderedScript(): HTMLElement {
  const scripts = renderToFragment(<DisplayPreferencesScript />).querySelectorAll("script");
  assert.equal(scripts.length, 1);
  new Function(scripts[0]?.textContent ?? "")();
  return document.documentElement;
}

test("DisplayPreferencesScript renders one inline script", () => {
  const scripts = renderToFragment(<DisplayPreferencesScript />).querySelectorAll("script");
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0]?.hasAttribute("src"), false);
  assert.ok(scripts[0]?.textContent);
});

test("no stored preference leaves both attributes off", () => {
  const html = runRenderedScript();
  assert.equal(html.hasAttribute("data-contrast"), false);
  assert.equal(html.hasAttribute("data-motion"), false);
});

test("stored preferences are copied onto <html>", () => {
  localStorage.setItem("docs-contrast", "more");
  localStorage.setItem("docs-motion", "reduced");
  const html = runRenderedScript();
  assert.equal(html.getAttribute("data-contrast"), "more");
  assert.equal(html.getAttribute("data-motion"), "reduced");
});

test("the other stored values are copied too", () => {
  localStorage.setItem("docs-contrast", "standard");
  localStorage.setItem("docs-motion", "full");
  const html = runRenderedScript();
  assert.equal(html.getAttribute("data-contrast"), "standard");
  assert.equal(html.getAttribute("data-motion"), "full");
});

test("an unknown stored value is ignored", () => {
  localStorage.setItem("docs-contrast", "high");
  localStorage.setItem("docs-motion", "system");
  const html = runRenderedScript();
  assert.equal(html.hasAttribute("data-contrast"), false);
  assert.equal(html.hasAttribute("data-motion"), false);
});

test("one preference set leaves the other off", () => {
  localStorage.setItem("docs-motion", "reduced");
  const html = runRenderedScript();
  assert.equal(html.hasAttribute("data-contrast"), false);
  assert.equal(html.getAttribute("data-motion"), "reduced");
});

test("storage that throws leaves both attributes off without throwing", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  const html = runRenderedScript();
  assert.equal(html.hasAttribute("data-contrast"), false);
  assert.equal(html.hasAttribute("data-motion"), false);
});
