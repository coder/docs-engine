import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { renderToFragment } from "../test/dom.js";
import {
  DISPLAY_PREFERENCES,
  DisplayPreferencesScript,
  THEME_PREFERENCE,
} from "./display-preferences.js";

const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

afterEach(() => {
  if (storageDescriptor) Object.defineProperty(globalThis, "localStorage", storageDescriptor);
  localStorage.clear();
  document.documentElement.removeAttribute("data-contrast");
  document.documentElement.removeAttribute("data-color-vision");
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("class");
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

test("a stored color-vision choice is copied onto <html>, and anything else is ignored", () => {
  localStorage.setItem("docs-color-vision", "protan-deuter");
  assert.equal(runRenderedScript().getAttribute("data-color-vision"), "protan-deuter");
  document.documentElement.removeAttribute("data-color-vision");
  localStorage.setItem("docs-color-vision", "tritan");
  assert.equal(runRenderedScript().getAttribute("data-color-vision"), "tritan");
  document.documentElement.removeAttribute("data-color-vision");
  for (const stored of ["tritanopia", "Tritan", "Protan-Deuter", "", "system"]) {
    localStorage.setItem("docs-color-vision", stored);
    assert.equal(runRenderedScript().hasAttribute("data-color-vision"), false, stored);
  }
});

test("color vision uses its own key and leaves contrast and motion alone", () => {
  localStorage.setItem("docs-color-vision", "protan-deuter");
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

test("a stored theme that is not light, dark, or system is cleared", () => {
  for (const stored of ["sr-only", "hidden", "", "Dark", "dark "]) {
    localStorage.setItem("theme", stored);
    runRenderedScript();
    assert.equal(localStorage.getItem("theme"), null, `theme ${JSON.stringify(stored)} is removed`);
  }
});

test("a valid stored theme is left in place", () => {
  for (const stored of ["light", "dark", "system"]) {
    localStorage.setItem("theme", stored);
    runRenderedScript();
    assert.equal(localStorage.getItem("theme"), stored);
  }
});

test("clearing a bad theme leaves other keys and the <html> class alone", () => {
  localStorage.setItem("theme", "sr-only");
  localStorage.setItem("docs-contrast", "more");
  localStorage.setItem("unrelated", "x");
  document.documentElement.className = "keep";
  const html = runRenderedScript();
  assert.equal(localStorage.getItem("theme"), null);
  assert.equal(localStorage.getItem("unrelated"), "x");
  assert.equal(html.getAttribute("data-contrast"), "more");
  assert.equal(html.className, "keep");
});

test("a bad stored theme does not stop the other preferences being applied", () => {
  localStorage.setItem("theme", "hidden");
  localStorage.setItem("docs-motion", "reduced");
  assert.equal(runRenderedScript().getAttribute("data-motion"), "reduced");
});

test("the head script matches the exported preference constants", () => {
  for (const { storageKey, attribute, values } of Object.values(DISPLAY_PREFERENCES)) {
    for (const value of values) {
      localStorage.clear();
      localStorage.setItem(storageKey, value);
      assert.equal(runRenderedScript().getAttribute(attribute), value);
      document.documentElement.removeAttribute(attribute);
    }
  }
  for (const value of THEME_PREFERENCE.values) {
    localStorage.clear();
    localStorage.setItem(THEME_PREFERENCE.storageKey, value);
    runRenderedScript();
    assert.equal(localStorage.getItem(THEME_PREFERENCE.storageKey), value);
  }
});
