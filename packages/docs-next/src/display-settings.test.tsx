import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { RootProvider } from "fumadocs-ui/provider/base";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { DisplaySettings } from "./display-settings.js";

const html = document.documentElement;
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function reset(): void {
  if (storageDescriptor) Object.defineProperty(globalThis, "localStorage", storageDescriptor);
  localStorage.clear();
  html.removeAttribute("data-contrast");
  html.removeAttribute("data-color-vision");
  html.removeAttribute("data-motion");
  html.removeAttribute("class");
  html.removeAttribute("style");
}

async function mount(t: TestContext): Promise<HTMLButtonElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    reset();
  });
  await act(async () => {
    root.render(
      <RootProvider search={{ enabled: false }}>
        <DisplaySettings />
      </RootProvider>,
    );
  });
  const trigger = container.querySelector("button");
  assert.ok(trigger);
  return trigger;
}

async function open(t: TestContext): Promise<{ trigger: HTMLButtonElement; dialog: HTMLElement }> {
  const trigger = await mount(t);
  await act(async () => trigger.click());
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog, "the panel opens");
  return { trigger, dialog };
}

function group(dialog: HTMLElement, legend: string): HTMLFieldSetElement {
  const found = [...dialog.querySelectorAll("fieldset")].find(
    (f) => f.querySelector("legend")?.textContent === legend,
  );
  assert.ok(found, `a ${legend} group`);
  return found;
}

function radio(dialog: HTMLElement, legend: string, label: string): HTMLInputElement {
  const found = [...group(dialog, legend).querySelectorAll("label")].find(
    (l) => l.textContent === label,
  );
  const input = found?.querySelector<HTMLInputElement>('input[type="radio"]');
  assert.ok(input, `a ${label} option under ${legend}`);
  return input;
}

async function choose(input: HTMLInputElement): Promise<void> {
  await act(async () => input.click());
}

const checkedLabel = (dialog: HTMLElement, legend: string) =>
  group(dialog, legend).querySelector("input:checked")?.closest("label")?.textContent;

test("the trigger is one labelled icon button that reports whether the panel is open", async (t) => {
  const trigger = await mount(t);
  assert.equal(trigger.getAttribute("aria-label"), "Display settings");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(trigger.querySelector("svg")?.getAttribute("aria-hidden"), "true");
  assert.equal(trigger.closest("[data-theme-toggle]") !== null, true);
  await act(async () => trigger.click());
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
});

test("the server render is the trigger alone, with no panel and no inline script", () => {
  const fragment = renderToFragment(
    <RootProvider search={{ enabled: false }} theme={{ enabled: false }}>
      <DisplaySettings />
    </RootProvider>,
  );
  assert.equal(fragment.querySelectorAll("button").length, 1);
  assert.equal(fragment.querySelector("fieldset"), null);
  assert.equal(fragment.querySelector("script"), null);
});

test("the panel is a dialog named by its title, with four radio groups", async (t) => {
  const { dialog } = await open(t);
  const titleId = dialog.getAttribute("aria-labelledby");
  assert.ok(titleId);
  assert.equal(document.getElementById(titleId)?.textContent, "Display settings");
  const rows = [...dialog.querySelectorAll("fieldset")].map((f) => ({
    legend: f.querySelector("legend")?.textContent,
    options: [...f.querySelectorAll("label")].map((l) => l.textContent),
    names: new Set([...f.querySelectorAll("input")].map((i) => i.name)),
    types: new Set([...f.querySelectorAll("input")].map((i) => i.type)),
  }));
  assert.deepEqual(
    rows.map(({ legend, options }) => ({ legend, options })),
    [
      { legend: "Theme", options: ["System", "Light", "Dark"] },
      { legend: "Contrast", options: ["System", "Standard", "More"] },
      {
        legend: "Color vision",
        options: ["Standard", "Protanopia and deuteranopia", "Tritanopia"],
      },
      { legend: "Motion", options: ["System", "Full", "Reduced"] },
    ],
  );
  for (const row of rows) {
    assert.deepEqual([...row.types], ["radio"]);
    assert.equal(
      row.names.size,
      1,
      `${row.legend} options share one name, so arrows move between them`,
    );
  }
  assert.equal(new Set(rows.flatMap((r) => [...r.names])).size, 4, "each group has its own name");
});

test("the color vision row starts on Standard and its hint describes the selected choice", async (t) => {
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Color vision"), "Standard");
  const hintId = group(dialog, "Color vision").getAttribute("aria-describedby");
  assert.ok(hintId);
  const hint = () => document.getElementById(hintId)?.textContent;
  assert.equal(hint(), "The default colors.");
  await choose(radio(dialog, "Color vision", "Protanopia and deuteranopia"));
  assert.equal(hint(), "For people who find reds and greens hard to tell apart.");
  await choose(radio(dialog, "Color vision", "Tritanopia"));
  assert.equal(
    hint(),
    "For people who find blues and greens, or yellows and purples, hard to tell apart.",
  );
});

test("choosing Tritanopia sets the attribute and storage, switches between all three, and Standard clears them", async (t) => {
  const { dialog } = await open(t);
  await choose(radio(dialog, "Color vision", "Tritanopia"));
  assert.equal(html.getAttribute("data-color-vision"), "tritan");
  assert.equal(localStorage.getItem("docs-color-vision"), "tritan");
  assert.equal(checkedLabel(dialog, "Color vision"), "Tritanopia");
  await choose(radio(dialog, "Color vision", "Protanopia and deuteranopia"));
  assert.equal(html.getAttribute("data-color-vision"), "protan-deuter");
  assert.equal(localStorage.getItem("docs-color-vision"), "protan-deuter");
  await choose(radio(dialog, "Color vision", "Tritanopia"));
  await choose(radio(dialog, "Color vision", "Standard"));
  assert.equal(html.hasAttribute("data-color-vision"), false);
  assert.equal(localStorage.getItem("docs-color-vision"), null);
});

test("the panel opens on a stored Tritanopia choice", async (t) => {
  localStorage.setItem("docs-color-vision", "tritan");
  html.setAttribute("data-color-vision", "tritan");
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Color vision"), "Tritanopia");
});

test("choosing protanopia and deuteranopia sets the attribute and storage, and Standard clears them", async (t) => {
  const { dialog } = await open(t);
  await choose(radio(dialog, "Color vision", "Protanopia and deuteranopia"));
  assert.equal(html.getAttribute("data-color-vision"), "protan-deuter");
  assert.equal(localStorage.getItem("docs-color-vision"), "protan-deuter");
  assert.equal(checkedLabel(dialog, "Color vision"), "Protanopia and deuteranopia");
  assert.equal(html.hasAttribute("data-contrast"), false, "contrast is untouched");
  await choose(radio(dialog, "Color vision", "Standard"));
  assert.equal(html.hasAttribute("data-color-vision"), false);
  assert.equal(localStorage.getItem("docs-color-vision"), null);
  assert.equal(checkedLabel(dialog, "Color vision"), "Standard");
});

test("the panel opens on the applied color vision choice", async (t) => {
  localStorage.setItem("docs-color-vision", "protan-deuter");
  html.setAttribute("data-color-vision", "protan-deuter");
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Color vision"), "Protanopia and deuteranopia");
});

test("every row starts on System, and the theme row says what the system resolves to", async (t) => {
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Theme"), "System");
  assert.equal(checkedLabel(dialog, "Contrast"), "System");
  assert.equal(checkedLabel(dialog, "Motion"), "System");
  const theme = group(dialog, "Theme");
  const hintId = theme.getAttribute("aria-describedby");
  assert.ok(hintId);
  assert.equal(document.getElementById(hintId)?.textContent, "Following your system: light");
  assert.equal(group(dialog, "Contrast").hasAttribute("aria-describedby"), false);
});

test("picking a theme applies it through next-themes and drops the system hint", async (t) => {
  const { dialog } = await open(t);
  await choose(radio(dialog, "Theme", "Dark"));
  assert.ok(html.classList.contains("dark"));
  assert.equal(localStorage.getItem("theme"), "dark");
  assert.equal(checkedLabel(dialog, "Theme"), "Dark");
  assert.equal(group(dialog, "Theme").hasAttribute("aria-describedby"), false);
  assert.equal(dialog.textContent?.includes("Following your system"), false);
  await choose(radio(dialog, "Theme", "Light"));
  assert.ok(html.classList.contains("light"));
  assert.equal(localStorage.getItem("theme"), "light");
  await choose(radio(dialog, "Theme", "System"));
  assert.equal(localStorage.getItem("theme"), "system");
  assert.equal(
    document.getElementById(group(dialog, "Theme").getAttribute("aria-describedby") ?? "")
      ?.textContent,
    "Following your system: light",
  );
});

test("contrast and motion choices set the <html> attributes and storage at once", async (t) => {
  const { dialog } = await open(t);
  await choose(radio(dialog, "Contrast", "More"));
  await choose(radio(dialog, "Motion", "Reduced"));
  assert.equal(html.getAttribute("data-contrast"), "more");
  assert.equal(html.getAttribute("data-motion"), "reduced");
  assert.equal(localStorage.getItem("docs-contrast"), "more");
  assert.equal(localStorage.getItem("docs-motion"), "reduced");
  assert.equal(checkedLabel(dialog, "Contrast"), "More");
  assert.equal(checkedLabel(dialog, "Motion"), "Reduced");

  await choose(radio(dialog, "Contrast", "Standard"));
  await choose(radio(dialog, "Motion", "Full"));
  assert.equal(html.getAttribute("data-contrast"), "standard");
  assert.equal(html.getAttribute("data-motion"), "full");
  assert.equal(localStorage.getItem("docs-contrast"), "standard");
  assert.equal(localStorage.getItem("docs-motion"), "full");
});

test("System removes the attribute and the stored value", async (t) => {
  localStorage.setItem("docs-contrast", "more");
  html.setAttribute("data-contrast", "more");
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Contrast"), "More", "the panel opens on the applied choice");
  await choose(radio(dialog, "Contrast", "System"));
  assert.equal(html.hasAttribute("data-contrast"), false);
  assert.equal(localStorage.getItem("docs-contrast"), null);
});

test("with storage blocked, a choice still applies to the page", async (t) => {
  const { dialog } = await open(t);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  await choose(radio(dialog, "Motion", "Reduced"));
  assert.equal(html.getAttribute("data-motion"), "reduced");
  assert.equal(checkedLabel(dialog, "Motion"), "Reduced");
});

test("Escape closes the panel and returns focus to the trigger", async (t) => {
  const { trigger, dialog } = await open(t);
  assert.ok(dialog.contains(document.activeElement), "focus moves into the panel");
  assert.equal(document.activeElement?.getAttribute("type"), "radio");
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  // Radix hands focus back in a timer it sets while unmounting the panel.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.equal(document.body.querySelector('[role="dialog"]'), null);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.ok(document.activeElement === trigger, "focus is back on the trigger");
});

test("with a non-default theme stored, opening the panel focuses the checked radio, not System", async (t) => {
  localStorage.setItem("theme", "dark");
  const { dialog } = await open(t);
  assert.equal(checkedLabel(dialog, "Theme"), "Dark");
  assert.equal(
    document.activeElement,
    radio(dialog, "Theme", "Dark"),
    "focus lands on the checked radio, not the first tabbable one",
  );
});
