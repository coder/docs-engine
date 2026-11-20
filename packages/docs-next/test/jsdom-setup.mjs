// jsdom environment for the docs-next component tests, loaded as a Node
// --import preload so the DOM globals exist before React DOM and fumadocs-ui
// are imported by any test file. Kept as plain .mjs outside src/ so it is not
// part of the TypeScript build and needs no jsdom type stubs. The same pattern
// docs-ui uses for its own component tests (see that package's
// test/jsdom-setup.mjs).
//
// `ViewOptions` is a fumadocs (Radix) popover: its items render into a body
// portal that emits nothing at all under renderToStaticMarkup, so the only way
// to assert what the dropdown actually shows is to mount it in a DOM and open
// it. Radix and floating-ui expect a handful of browser globals jsdom does not
// provide on its own (ResizeObserver, matchMedia, requestAnimationFrame,
// scrollIntoView); they are stubbed minimally, since the tests assert the
// rendered items, not layout or animation.
import { JSDOM } from "jsdom";
import { guardDomAssertions } from "../../docs-ui/test/assert-dom.mjs";

guardDomAssertions();

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  // The origin every test URL shares. A test that cares about the path sets it
  // with history.replaceState, which stays within this origin.
  url: "https://coder.com/",
  pretendToBeVisual: true,
});
const { window } = dom;

for (const [key, value] of [
  ["window", window],
  ["document", window.document],
  ["navigator", window.navigator],
  ["sessionStorage", window.sessionStorage],
  ["localStorage", window.localStorage],
]) {
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

// Expose every DOM interface jsdom defines (Element, NodeFilter, CustomEvent,
// HTMLInputElement, ...) rather than an ever-growing hand-picked list: Radix
// popovers and floating-ui instanceof-check and construct many of them, and
// each one they touch must come from the same jsdom realm. Node globals that
// already exist are left alone.
for (const key of Object.getOwnPropertyNames(window)) {
  if (/^[A-Z]/.test(key) && !(key in globalThis)) {
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true });
  }
}
// Node ships its own Event/CustomEvent globals, which the loop above therefore
// skips - but events constructed from Node's classes are rejected by jsdom's
// dispatchEvent ("parameter 1 is not of type 'Event'"), so the event family
// must come from the jsdom realm.
for (const key of ["Event", "CustomEvent", "EventTarget", "MessageEvent"]) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true });
}
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
// The search dialog scrolls the highlighted result into view with
// compute-scroll-into-view, which reads the viewport size and scroll offsets
// as bare globals.
for (const key of ["innerWidth", "innerHeight", "scrollX", "scrollY"]) {
  Object.defineProperty(globalThis, key, { get: () => window[key], configurable: true });
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = ResizeObserverStub;
globalThis.ResizeObserver = ResizeObserverStub;

// Fumadocs' TOC provider observes the headings; nothing here asserts on what it sees.
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
window.IntersectionObserver = IntersectionObserverStub;
globalThis.IntersectionObserver = IntersectionObserverStub;

window.matchMedia ||= () => ({
  matches: false,
  media: "",
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent() {
    return false;
  },
});
globalThis.matchMedia = window.matchMedia;

globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = globalThis.requestAnimationFrame;
window.cancelAnimationFrame = globalThis.cancelAnimationFrame;

window.Element.prototype.scrollIntoView ||= () => {};
window.Element.prototype.scrollTo ||= () => {};

// Next's link prefetching and Fumadocs' sidebar scrolling read these as bare globals.
for (const key of ["self", "innerWidth", "innerHeight"]) {
  if (!(key in globalThis)) {
    Object.defineProperty(globalThis, key, {
      get: () => (key === "self" ? window : window[key]),
      configurable: true,
    });
  }
}

// React's test helpers expect this flag when act() is used to flush effects.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
