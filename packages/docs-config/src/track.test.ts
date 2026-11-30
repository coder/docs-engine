import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GTM_CONTAINER_ID } from "./analytics.js";
import { trackDocsEvent } from "./track.js";

const realWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

type FakeWindow = Record<string, unknown>;

function useWindow(setup: (window: FakeWindow) => void): FakeWindow {
  const window: FakeWindow = {};
  setup(window);
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  return window;
}

function layerOf(window: FakeWindow): unknown[] {
  const layer = window.dataLayer;
  assert.ok(Array.isArray(layer));
  return layer;
}

afterEach(() => {
  if (realWindow) Object.defineProperty(globalThis, "window", realWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("trackDocsEvent pushes nothing while the container is absent, and queues nothing", () => {
  const window = useWindow((w) => (w.dataLayer = []));
  trackDocsEvent("docs_search", { search_term: "token" });
  assert.equal(layerOf(window).length, 0);
  window.google_tag_manager = { [GTM_CONTAINER_ID]: {} };
  assert.equal(layerOf(window).length, 0);
});

test("trackDocsEvent pushes nothing for another container or without a data layer", () => {
  const other = useWindow((w) => {
    w.dataLayer = [];
    w.google_tag_manager = { "GTM-OTHER": {} };
  });
  trackDocsEvent("docs_search");
  assert.equal(layerOf(other).length, 0);
  const bare = useWindow((w) => (w.google_tag_manager = { [GTM_CONTAINER_ID]: {} }));
  trackDocsEvent("docs_search");
  assert.equal(bare.dataLayer, undefined);
});

test("trackDocsEvent pushes the event and its fields once the container is present", () => {
  const window = useWindow((w) => {
    w.dataLayer = [];
    w.google_tag_manager = { [GTM_CONTAINER_ID]: {} };
  });
  trackDocsEvent("docs_product_switch", { from_product: "coder", to_product: "code-server" });
  const layer = layerOf(window);
  assert.equal(layer.length, 1);
  assert.deepEqual(layer[0], {
    event: "docs_product_switch",
    from_product: "coder",
    to_product: "code-server",
  });
});

test("trackDocsEvent does nothing outside a browser", () => {
  Reflect.deleteProperty(globalThis, "window");
  trackDocsEvent("docs_search");
});
