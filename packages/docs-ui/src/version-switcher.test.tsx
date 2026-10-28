import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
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
  return [...document.body.querySelectorAll("[data-radix-popper-content-wrapper] a")];
}

const options: VersionSwitcherOption[] = [
  { id: "2.20", label: "2.20", href: "/", channel: "mainline", current: true },
  { id: "2.19", label: "2.19", href: "/v2.19", channel: "stable" },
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
    ["/", "/v2.19", "/@nick/preview"],
  );
  assert.match(links[1]?.textContent ?? "", /2\.19/);
  assert.match(links[1]?.textContent ?? "", /Stable/);
  // The branch option has no channel, so it renders no badge.
  assert.equal((links[2]?.textContent ?? "").trim(), "nick/preview");
});

test("VersionSwitcher marks the current option with aria-current", async () => {
  await render(options);
  const links = await openPopover();
  assert.equal(content().querySelector('[role="dialog"]')?.getAttribute("aria-label"), "Versions");
  const current = links.find((link) => link.getAttribute("aria-current") === "true");
  assert.equal(current?.getAttribute("href"), "/");
});

test("VersionSwitcher renders nothing when given no options", async () => {
  await render([]);
  assert.equal(container.querySelector("button"), null);
});

const grouped: VersionSwitcherOption[] = [
  {
    id: "2.37",
    label: "v2.37",
    href: "/",
    channel: "mainline",
    tags: [{ id: "2.37.0", label: "v2.37.0", href: "/@v2.37.0" }],
  },
  {
    id: "2.36",
    label: "v2.36",
    href: "/v2.36",
    channel: "stable",
    tags: [
      { id: "2.36.4", label: "v2.36.4", href: "/@v2.36.4", current: true },
      { id: "2.36.3", label: "v2.36.3", href: "/@v2.36.3" },
    ],
  },
  {
    id: "2.35",
    label: "v2.35",
    href: "/v2.35",
    tags: [{ id: "2.35.7", label: "v2.35.7", href: "/@v2.35.7" }],
  },
  { id: "main", label: "main", href: "/@main", channel: "development" },
];

function content() {
  const wrapper = document.body.querySelector("[data-radix-popper-content-wrapper]");
  assert.ok(wrapper);
  return wrapper;
}

function visibleHrefs() {
  return [...content().querySelectorAll("a")].map((link) => link.getAttribute("href"));
}

function toggle(label: string) {
  const button = content().querySelector(`button[aria-label="${label}"]`);
  assert.ok(button, `no toggle named ${label}`);
  return button as HTMLButtonElement;
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

async function type(value: string) {
  const input = content().querySelector('input[type="search"]') as HTMLInputElement | null;
  assert.ok(input);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  return input;
}

async function key(target: Element, name: string) {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true }));
  });
}

test("VersionSwitcher shows a current tag in the trigger and starts only its line expanded", async () => {
  await render(grouped);
  assert.match(container.querySelector("button")?.textContent ?? "", /v2\.36\.4/);
  await openPopover();
  assert.deepEqual(visibleHrefs(), ["/", "/v2.36", "/@v2.36.4", "/@v2.36.3", "/v2.35", "/@main"]);
  assert.equal(toggle("v2.37 tags").getAttribute("aria-expanded"), "false");
  assert.equal(toggle("v2.36 tags").getAttribute("aria-expanded"), "true");
  const current = content().querySelector('a[aria-current="true"]');
  assert.equal(current?.getAttribute("href"), "/@v2.36.4");
});

test("VersionSwitcher section toggles are buttons that expand and collapse a line's tags", async () => {
  await render(grouped);
  await openPopover();
  const opener = toggle("v2.35 tags");
  assert.equal(opener.tagName, "BUTTON");
  assert.equal(opener.getAttribute("type"), "button");
  const controlled = opener.getAttribute("aria-controls");
  assert.ok(controlled);
  await click(opener);
  assert.equal(toggle("v2.35 tags").getAttribute("aria-expanded"), "true");
  assert.ok(document.getElementById(controlled)?.querySelector('a[href="/@v2.35.7"]'));
  await click(toggle("v2.36 tags"));
  assert.deepEqual(visibleHrefs(), ["/", "/v2.36", "/v2.35", "/@v2.35.7", "/@main"]);
});

test("VersionSwitcher search filters lines and tags and expands a matching tag's line", async () => {
  await render(grouped);
  await openPopover();
  await type("35.7");
  assert.deepEqual(visibleHrefs(), ["/v2.35", "/@v2.35.7"]);
  assert.equal(toggle("v2.35 tags").getAttribute("aria-expanded"), "true");
  await type("zzz");
  assert.deepEqual(visibleHrefs(), []);
  assert.match(content().textContent ?? "", /No matching versions/);
  await type("");
  assert.deepEqual(visibleHrefs(), ["/", "/v2.36", "/@v2.36.4", "/@v2.36.3", "/v2.35", "/@main"]);
});

test("VersionSwitcher clears search-driven expansion once the field empties", async () => {
  await render(grouped);
  await openPopover();
  await type("2");
  await type("");
  assert.equal(toggle("v2.37 tags").getAttribute("aria-expanded"), "false");
  assert.equal(toggle("v2.36 tags").getAttribute("aria-expanded"), "true");
  assert.equal(toggle("v2.35 tags").getAttribute("aria-expanded"), "false");
});

test("VersionSwitcher arrow keys move focus through the search field and visible entries", async () => {
  await render(grouped);
  await openPopover();
  const input = await type("2.36");
  input.focus();
  await key(input, "ArrowDown");
  assert.equal(document.activeElement?.getAttribute("href"), "/v2.36");
  await key(document.activeElement as Element, "ArrowDown");
  assert.equal(document.activeElement?.getAttribute("href"), "/@v2.36.4");
  await key(document.activeElement as Element, "End");
  assert.equal(document.activeElement?.getAttribute("href"), "/@v2.36.3");
  await key(document.activeElement as Element, "ArrowDown");
  assert.equal(document.activeElement?.getAttribute("href"), "/@v2.36.3");
  await key(document.activeElement as Element, "Home");
  assert.equal(document.activeElement, input);
  await key(document.activeElement as Element, "ArrowUp");
  assert.equal(document.activeElement, input);
});

test("VersionSwitcher arrow keys from a section toggle move to the entries beside it", async () => {
  await render(grouped);
  await openPopover();
  const opener = toggle("v2.36 tags");
  opener.focus();
  await key(opener, "ArrowDown");
  assert.equal(document.activeElement?.getAttribute("href"), "/@v2.36.4");
  opener.focus();
  await key(opener, "ArrowUp");
  assert.equal(document.activeElement?.getAttribute("href"), "/v2.36");
});

test("VersionSwitcher Enter in the search field follows the first match", async () => {
  await render(grouped);
  await openPopover();
  const input = await type("35.7");
  const followed: string[] = [];
  const first = content().querySelector('a[href="/v2.35"]') as HTMLAnchorElement;
  first.addEventListener("click", (event) => {
    event.preventDefault();
    followed.push(first.getAttribute("href") ?? "");
  });
  await key(input, "Enter");
  assert.deepEqual(followed, ["/v2.35"]);
});

test("VersionSwitcher without tags renders no search field or toggles", async () => {
  await render(options);
  await openPopover();
  assert.equal(content().querySelector("input"), null);
  assert.equal(content().querySelector("button"), null);
});
