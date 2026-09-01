import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { VersionSwitcher, type VersionSwitcherOption } from "./version-switcher.js";

// Rendered against a jsdom DOM (set up by test/jsdom-setup.mjs). VersionSwitcher
// is a Radix popover: the trigger button is always in the DOM, but the option
// list renders into a body portal only while open, so list assertions click the
// trigger first and query document.body.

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

async function render(options: VersionSwitcherOption[]) {
  await act(async () => {
    root.render(<VersionSwitcher options={options} />);
  });
}

async function openPopover() {
  const trigger = container.querySelector("button");
  assert.ok(trigger);
  await act(async () => {
    trigger.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  return [...document.body.querySelectorAll('[data-radix-popper-content-wrapper] a')];
}

const options: VersionSwitcherOption[] = [
  { id: "2.20", label: "2.20", href: "/", channel: "mainline", current: true },
  { id: "2.19", label: "2.19", href: "/@2.19", channel: "stable" },
  { id: "nick/preview", label: "nick/preview", href: "/@nick/preview" },
];

test("VersionSwitcher shows the current version in the trigger with its channel badge", async () => {
  await render(options);
  const trigger = container.querySelector("button");
  assert.ok(trigger);
  assert.match(trigger.textContent ?? "", /2\.20/);
  assert.match(trigger.textContent ?? "", /Mainline/);
});

test("VersionSwitcher lists every option as a link with its resolved href and channel", async () => {
  await render(options);
  const links = await openPopover();
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    ["/", "/@2.19", "/@nick/preview"],
  );
  assert.match(links[1]?.textContent ?? "", /2\.19/);
  assert.match(links[1]?.textContent ?? "", /Stable/);
  // The branch option has no channel, so it renders no badge.
  assert.equal((links[2]?.textContent ?? "").trim(), "nick/preview");
});

test("VersionSwitcher marks the current option with aria-current", async () => {
  await render(options);
  const links = await openPopover();
  const current = links.find((link) => link.getAttribute("aria-current") === "true");
  assert.equal(current?.getAttribute("href"), "/");
});

test("VersionSwitcher renders nothing when given no options", async () => {
  await render([]);
  assert.equal(container.querySelector("button"), null);
});
