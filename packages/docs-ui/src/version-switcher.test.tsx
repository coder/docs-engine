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
    ["/@nick/preview", "/", "/v2.19"],
  );
  assert.match(links[2]?.textContent ?? "", /2\.19/);
  assert.match(links[2]?.textContent ?? "", /Stable/);
  // The branch option has no channel, so it renders no badge.
  assert.equal((links[0]?.textContent ?? "").trim(), "nick/preview");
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

function buttonNamed(name: string) {
  const button = [...content().querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  assert.ok(button, `no button named ${name}`);
  return button;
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
  assert.deepEqual(visibleHrefs(), ["/@main", "/", "/v2.36", "/@v2.36.4", "/@v2.36.3"]);
  assert.equal(toggle("v2.37 tags").getAttribute("aria-expanded"), "false");
  assert.equal(toggle("v2.36 tags").getAttribute("aria-expanded"), "true");
  const current = content().querySelector('a[aria-current="true"]');
  assert.equal(current?.getAttribute("href"), "/@v2.36.4");
});

test("VersionSwitcher section toggles are buttons that expand and collapse a line's tags", async () => {
  await render(grouped);
  await openPopover();
  await click(buttonNamed("Show 1 unsupported version"));
  const opener = toggle("v2.35 tags");
  assert.equal(opener.tagName, "BUTTON");
  assert.equal(opener.getAttribute("type"), "button");
  const controlled = opener.getAttribute("aria-controls");
  assert.ok(controlled);
  await click(opener);
  assert.equal(toggle("v2.35 tags").getAttribute("aria-expanded"), "true");
  assert.ok(document.getElementById(controlled)?.querySelector('a[href="/@v2.35.7"]'));
  await click(toggle("v2.36 tags"));
  assert.deepEqual(visibleHrefs(), ["/@main", "/", "/v2.36", "/v2.35", "/@v2.35.7"]);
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
  assert.deepEqual(visibleHrefs(), ["/@main", "/", "/v2.36", "/@v2.36.4", "/@v2.36.3"]);
});

test("VersionSwitcher clears search-driven expansion once the field empties", async () => {
  await render(grouped);
  await openPopover();
  await click(buttonNamed("Show 1 unsupported version"));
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

function line(id: string, support: VersionSwitcherOption["support"], extra = {}) {
  const option: VersionSwitcherOption = { id, label: `v${id}`, href: `/v${id}`, ...extra };
  if (support) option.support = support;
  return option;
}

// The live document's support split, shuffled so the switcher has to sort it.
const unsupportedIds = ["2.35", "2.33", "2.32", "2.31", "2.30"];
for (let minor = 28; minor >= 9; minor--) unsupportedIds.push(`2.${minor}`);
const live: VersionSwitcherOption[] = [
  line("2.9", "unsupported"),
  line("2.29", "supported", { channel: "esr" }),
  line("2.38", "supported", { channel: "mainline", current: true }),
  { id: "main", label: "main", href: "/@main", channel: "development", support: "development" },
  line("2.10", "unsupported"),
  line("2.39", "development"),
  line("2.36", "supported", { channel: "security", tags: [line("2.36.1", undefined)] }),
  line("2.37", "supported", { channel: "stable" }),
  line("2.34", "supported", { channel: "esr" }),
  ...unsupportedIds
    .filter((id) => id !== "2.9" && id !== "2.10")
    .map((id) => line(id, "unsupported")),
];

function groupSummary() {
  return [...content().querySelectorAll('[role="group"]')].map((group) => {
    const heading = document.getElementById(group.getAttribute("aria-labelledby") ?? "");
    return {
      name: heading?.textContent,
      ids: [...group.querySelectorAll("a[data-version-item]")]
        .filter((link) => !link.closest("[hidden]"))
        .map((link) => link.querySelector("span")?.textContent),
    };
  });
}

function unsupportedToggle() {
  const button = content().querySelector<HTMLButtonElement>("button[data-version-group-toggle]");
  assert.ok(button, "no unsupported toggle");
  return button;
}

test("VersionSwitcher groups versions as Development, Supported, Unsupported, newest first", async () => {
  await render(live);
  await openPopover();
  await click(unsupportedToggle());
  assert.deepEqual(groupSummary(), [
    { name: "Development", ids: ["main", "v2.39"] },
    { name: "Supported", ids: ["v2.38", "v2.37", "v2.36", "v2.34", "v2.29"] },
    { name: "Unsupported", ids: unsupportedIds.map((id) => `v${id}`) },
  ]);
});

test("VersionSwitcher groups versions in browsers without Array.prototype.toSorted", async () => {
  const toSorted = Object.getOwnPropertyDescriptor(Array.prototype, "toSorted");
  assert.ok(toSorted);
  Reflect.deleteProperty(Array.prototype, "toSorted");
  try {
    await render(live);
    await openPopover();
    await click(unsupportedToggle());
    assert.deepEqual(groupSummary(), [
      { name: "Development", ids: ["main", "v2.39"] },
      { name: "Supported", ids: ["v2.38", "v2.37", "v2.36", "v2.34", "v2.29"] },
      { name: "Unsupported", ids: unsupportedIds.map((id) => `v${id}`) },
    ]);
  } finally {
    Object.defineProperty(Array.prototype, "toSorted", toSorted);
  }
});

test("VersionSwitcher labels each group with its visible heading", async () => {
  await render(live);
  await openPopover();
  for (const group of content().querySelectorAll('[role="group"]')) {
    const heading = document.getElementById(group.getAttribute("aria-labelledby") ?? "");
    assert.ok(heading, "group has no heading");
    assert.ok(group.contains(heading));
    assert.equal(heading.closest("[hidden]"), null);
  }
});

test("VersionSwitcher starts Unsupported collapsed behind a toggle that counts it", async () => {
  await render(live);
  await openPopover();
  const button = unsupportedToggle();
  assert.equal(button.textContent?.trim(), "Show 25 unsupported versions");
  assert.equal(button.getAttribute("type"), "button");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  const list = document.getElementById(button.getAttribute("aria-controls") ?? "");
  assert.ok(list);
  assert.equal(list.hidden, true);
  assert.equal(list.querySelector("a"), null);
  await click(button);
  assert.equal(unsupportedToggle().getAttribute("aria-expanded"), "true");
  assert.equal(unsupportedToggle().textContent?.trim(), "Hide 25 unsupported versions");
  assert.equal(list.hidden, false);
  assert.equal(list.querySelectorAll("a").length, 25);
});

test("VersionSwitcher opens Unsupported when the current version is unsupported", async () => {
  await render(live.map((option) => ({ ...option, current: option.id === "2.10" })));
  await openPopover();
  assert.equal(unsupportedToggle().getAttribute("aria-expanded"), "true");
  const current = content().querySelector('a[aria-current="true"]');
  assert.equal(current?.getAttribute("href"), "/v2.10");
  assert.equal(current?.closest("[hidden]"), null);
});

test("VersionSwitcher search spans every group, hides empty ones, and opens Unsupported on a match", async () => {
  await render(live);
  await openPopover();
  await type("2.1");
  assert.deepEqual(groupSummary(), [
    {
      name: "Unsupported",
      ids: [
        "v2.19",
        "v2.18",
        "v2.17",
        "v2.16",
        "v2.15",
        "v2.14",
        "v2.13",
        "v2.12",
        "v2.11",
        "v2.10",
      ],
    },
  ]);
  await type("2.3");
  assert.deepEqual(
    groupSummary().map((group) => group.name),
    ["Development", "Supported", "Unsupported"],
  );
  await type("");
  assert.equal(unsupportedToggle().getAttribute("aria-expanded"), "false");
});

test("VersionSwitcher caps the list height and scrolls it under a pinned search field", async () => {
  await render(live);
  await openPopover();
  const dialog = content().querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(
    dialog.style.getPropertyValue("max-height"),
    "min(24rem, var(--radix-popover-content-available-height))",
  );
  const scroller = dialog.querySelector<HTMLElement>("[data-version-list]");
  assert.ok(scroller);
  assert.ok(scroller.classList.contains("overflow-y-auto"));
  assert.equal(scroller.querySelector('input[type="search"]'), null);
  assert.ok(dialog.querySelector('input[type="search"]'));
  assert.ok(scroller.querySelector('[role="group"]'));
});

test("VersionSwitcher arrow keys reach the Unsupported toggle and the groups around it", async () => {
  await render(live);
  await openPopover();
  const last = content().querySelector('a[href="/v2.29"]') as HTMLElement;
  last.focus();
  await key(last, "ArrowDown");
  assert.equal(document.activeElement, unsupportedToggle());
  await key(document.activeElement as Element, "ArrowUp");
  assert.equal(document.activeElement?.getAttribute("href"), "/v2.29");
  await click(unsupportedToggle());
  unsupportedToggle().focus();
  await key(unsupportedToggle(), "ArrowDown");
  assert.equal(document.activeElement?.getAttribute("href"), "/v2.35");
});

test("VersionSwitcher groups options without a support status by channel and id", async () => {
  await render([
    line("2.20", undefined, { channel: "mainline", current: true }),
    line("2.18", undefined),
    { id: "nick/preview", label: "nick/preview", href: "/@nick/preview" },
    line("2.19", undefined, { channel: "stable" }),
  ]);
  await openPopover();
  await click(unsupportedToggle());
  assert.deepEqual(groupSummary(), [
    { name: "Development", ids: ["nick/preview"] },
    { name: "Supported", ids: ["v2.20", "v2.19"] },
    { name: "Unsupported", ids: ["v2.18"] },
  ]);
});
