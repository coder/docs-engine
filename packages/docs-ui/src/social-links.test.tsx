import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { CODER_SOCIAL_LINKS } from "./social-links.js";

// Rendered against react-dom in the jsdom DOM set up by test/jsdom-setup.mjs, so
// the assertions read the real DOM the icons emit.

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

test("every profile is an https link with a name", () => {
  assert.deepEqual(
    CODER_SOCIAL_LINKS.map((link) => link.name),
    ["GitHub", "X", "LinkedIn", "Discord", "YouTube"],
  );
  for (const link of CODER_SOCIAL_LINKS) assert.equal(new URL(link.href).protocol, "https:");
});

test("every icon is an inline, decorative SVG that follows the text color", async () => {
  for (const link of CODER_SOCIAL_LINKS) {
    await act(async () => {
      root.render(link.icon);
    });
    const svg = container.querySelector("svg");
    assert.ok(svg, link.name);
    assert.equal(svg.getAttribute("fill"), "currentColor", link.name);
    assert.equal(svg.getAttribute("aria-hidden"), "true", link.name);
    assert.equal(container.querySelector("img, image, use"), null, link.name);
    for (const el of [svg, ...svg.querySelectorAll("*")]) {
      assert.equal(el.getAttribute("href"), null, link.name);
      assert.equal(el.getAttribute("style"), null, link.name);
    }
  }
});

test("every icon is coder.com's own mark on its own grid, not an icon set's", async () => {
  const viewBoxes: Record<string, string> = {
    GitHub: "0 0 16 17",
    X: "0 0 14 15",
    LinkedIn: "0 0 14 15",
    Discord: "0 0 16 13",
    YouTube: "0 0 16 12",
  };
  for (const link of CODER_SOCIAL_LINKS) {
    await act(async () => {
      root.render(link.icon);
    });
    const svg = container.querySelector("svg");
    assert.ok(svg, link.name);
    assert.equal(svg.getAttribute("viewBox"), viewBoxes[link.name], link.name);
    assert.ok(svg.classList.contains("docs-social-icon"), link.name);
    assert.equal(svg.getAttribute("focusable"), "false", link.name);
    assert.equal(svg.querySelector("clipPath, mask, defs, [fill='white']"), null, link.name);
    assert.ok(svg.querySelectorAll("path").length > 0, link.name);
  }
});
