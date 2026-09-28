import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { screenshotBackdropStyle } from "./screenshot-backdrop.js";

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

test("screenshotBackdropStyle prefixes both images with the base path", () => {
  assert.deepEqual(screenshotBackdropStyle("/beta-docs"), {
    "--docs-screenshot-backdrop": 'url("/beta-docs/brand/screenshot-bg-light.webp")',
    "--docs-screenshot-backdrop-dark": 'url("/beta-docs/brand/screenshot-bg-dark.webp")',
  });
});

test("screenshotBackdropStyle with an empty base path stays root-relative", () => {
  assert.deepEqual(screenshotBackdropStyle(""), {
    "--docs-screenshot-backdrop": 'url("/brand/screenshot-bg-light.webp")',
    "--docs-screenshot-backdrop-dark": 'url("/brand/screenshot-bg-dark.webp")',
  });
});

test("screenshotBackdropStyle renders as custom properties on the DOM node", async () => {
  await act(async () => {
    root.render(<div data-testid="frame" style={screenshotBackdropStyle("/beta-docs")} />);
  });
  const node = container.querySelector("[data-testid=frame]") as HTMLElement;
  assert.equal(
    node.style.getPropertyValue("--docs-screenshot-backdrop"),
    'url("/beta-docs/brand/screenshot-bg-light.webp")',
  );
  assert.equal(
    node.style.getPropertyValue("--docs-screenshot-backdrop-dark"),
    'url("/beta-docs/brand/screenshot-bg-dark.webp")',
  );
});
