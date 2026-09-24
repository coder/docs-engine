import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { CookiePreferencesButton, OsanoScript } from "./cookie-preferences.js";

const SRC = "https://cmp.osano.test/osano.js";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  for (const node of document.querySelectorAll("script[data-osano]")) node.remove();
  Reflect.deleteProperty(window, "Osano");
});

test("the button names what it opens and claims no control it cannot point at", async () => {
  await act(async () => root.render(<CookiePreferencesButton className="text-xs" />));
  const button = container.querySelector("button");
  assert.ok(button);
  assert.equal(container.children.length, 1);
  assert.equal(button?.tagName, "BUTTON");
  assert.equal(button?.textContent, "Cookie preferences");
  assert.equal(button?.getAttribute("type"), "button");
  assert.equal(button?.getAttribute("aria-haspopup"), "dialog");
  assert.ok(button?.classList.contains("text-xs"));
  assert.equal(button?.hasAttribute("aria-controls"), false);
});

test("the button opens Osano's drawer", async () => {
  const calls: string[] = [];
  (window as { Osano?: unknown }).Osano = { cm: { showDrawer: (id: string) => calls.push(id) } };
  await act(async () => root.render(<CookiePreferencesButton />));
  container.querySelector("button")?.click();
  assert.deepEqual(calls, ["osano-cm-dom-info-dialog-open"]);
});

test("the button does nothing, and does not throw, before Osano has loaded", async () => {
  await act(async () => root.render(<CookiePreferencesButton />));
  assert.doesNotThrow(() => container.querySelector("button")?.click());
});

test("OsanoScript renders nothing on the server", () => {
  assert.equal(renderToStaticMarkup(<OsanoScript src={SRC} />), "");
});

test("OsanoScript adds Osano to the head once the page has hydrated, and only once", async () => {
  await act(async () => root.render(<OsanoScript src={SRC} />));
  await act(async () => root.render(<OsanoScript src={SRC} />));
  const scripts = document.head.querySelectorAll("script[data-osano]");
  assert.equal(scripts.length, 1);
  assert.equal((scripts[0] as HTMLScriptElement).src, SRC);
  // Loaded the same way the bootstrap loads GTM, and matching coder.com's
  // `afterInteractive` timing.
  assert.equal((scripts[0] as HTMLScriptElement).async, true);
});
