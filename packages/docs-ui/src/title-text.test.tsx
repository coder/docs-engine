import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { TitleText } from "./title-text.js";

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

test("TitleText renders a code title as <code> with the backticks stripped", async () => {
  await render(<TitleText title="`coder oauth2-provider dcr disable`" />);
  const code = container.querySelector("code");
  assert.ok(code);
  assert.equal(code.textContent, "coder oauth2-provider dcr disable");
  assert.equal(container.textContent, "coder oauth2-provider dcr disable");
});

test("TitleText renders a plain title as text with no <code>", async () => {
  await render(<TitleText title="Administration" />);
  assert.equal(container.querySelector("code"), null);
  assert.equal(container.textContent, "Administration");
});
