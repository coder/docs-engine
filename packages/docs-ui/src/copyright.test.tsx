import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Copyright } from "./copyright.js";

// Rendered against react-dom in the jsdom DOM set up by test/jsdom-setup.mjs, so
// the assertions read the real text the footer emits.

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

test("Copyright renders the notice with the injected year and default owner", async () => {
  await render(<Copyright year={2026} />);
  assert.equal(container.textContent, "© 2026 Coder Technologies. All Rights Reserved.");
});

test("Copyright uses the year it is given rather than the current year", async () => {
  await render(<Copyright year={2019} />);
  assert.equal(container.textContent, "© 2019 Coder Technologies. All Rights Reserved.");
});

test("Copyright honors an explicit owner", async () => {
  await render(<Copyright year={2026} owner="Coder Technologies, Inc." />);
  assert.equal(container.textContent, "© 2026 Coder Technologies, Inc. All Rights Reserved.");
});

test("Copyright forwards className", async () => {
  await render(<Copyright year={2026} className="text-xs" />);
  assert.equal(container.querySelector("p")?.className, "text-xs");
});
