import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { ExperimentalNote, PremiumCallout } from "./annotations.js";
import { Callout } from "./callout.js";

// Rendered against react-dom in the jsdom DOM set up by test/jsdom-setup.mjs, so
// the assertions read the real DOM the brand styles hang on.

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

test("Callout carries the class the brand styles hang on, keeping the Fumadocs type color", async () => {
  await render(
    <Callout type="error" title="Caution">
      <p>Body.</p>
    </Callout>,
  );
  const el = container.querySelector<HTMLElement>(".docs-callout");
  assert.ok(el);
  assert.ok(el.classList.contains("docs-callout"));
  assert.match(el.style.getPropertyValue("--callout-color"), /var\(--color-fd-error\b/);
  assert.equal(container.querySelector("p")?.textContent, "Caution");
});

test("Callout keeps a caller's own class alongside the brand class", async () => {
  await render(<Callout className="extra">Body.</Callout>);
  const el = container.querySelector(".docs-callout");
  assert.ok(el);
  assert.ok(el.classList.contains("docs-callout"));
  assert.ok(el.classList.contains("extra"));
});

test("the annotation callouts use the branded Callout", async () => {
  await render(<PremiumCallout>Body.</PremiumCallout>);
  assert.ok(container.querySelector(".docs-callout"));

  await render(<ExperimentalNote flag="f" displayName="F" />);
  assert.ok(container.querySelector(".docs-callout"));
});
