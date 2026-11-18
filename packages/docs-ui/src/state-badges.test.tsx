import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderToFragment as render } from "../test/dom.js";
import { StateBadges } from "./state-badges.js";

test("the sidebar pills are plain spans, one per state, in one wrapper span, never a link", () => {
  const root = render(<StateBadges states={["premium", "early access"]} />);
  assert.equal(root.children.length, 1, "one element for the sidebar item to lay out");
  const wrapper = root.firstElementChild;
  assert.equal(wrapper?.tagName, "SPAN");
  assert.equal(wrapper?.className, "docs-state-pills-sidebar");
  assert.deepEqual(
    [...(wrapper?.children ?? [])].map((el) => ({
      tag: el.tagName,
      className: el.className,
      state: el.getAttribute("data-state"),
      tone: el.getAttribute("data-tone"),
      variant: el.getAttribute("data-variant"),
      label: el.getAttribute("aria-label"),
      text: el.textContent,
    })),
    [
      {
        tag: "SPAN",
        className: "docs-state-pill",
        state: "premium",
        tone: "purple",
        variant: "sidebar",
        label: "Premium",
        text: "Premium",
      },
      {
        tag: "SPAN",
        className: "docs-state-pill",
        state: "early access",
        tone: "orange",
        variant: "sidebar",
        label: "Early Access",
        text: "EA",
      },
    ],
  );
  assert.equal(root.querySelector("a"), null);
});

test("a single state still renders the wrapper, so one pill and two sit the same way", () => {
  const root = render(<StateBadges states={["premium"]} />);
  const wrapper = root.querySelector(".docs-state-pills-sidebar");
  assert.equal(root.children.length, 1);
  assert.equal(root.firstElementChild, wrapper);
  assert.deepEqual(
    [...(wrapper?.children ?? [])].map((el) => el.getAttribute("aria-label")),
    ["Premium"],
  );
});

test("nothing renders for no states, and an unknown value is skipped", () => {
  assert.equal(renderToStaticMarkup(<StateBadges states={[]} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={undefined} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={["gold"]} />), "");
  const mixed = render(<StateBadges states={["gold", "beta"]} />);
  assert.deepEqual(
    [...mixed.querySelectorAll(".docs-state-pill")].map((el) => el.getAttribute("data-state")),
    ["beta"],
  );
});

test("the alias spelling renders the same pill as the manifest spelling", () => {
  const pill = render(<StateBadges states={["early_access"]} />).querySelector<HTMLElement>(
    '[data-state="early_access"]',
  );
  assert.equal(pill?.dataset.tone, "orange");
  assert.equal(pill?.textContent, "EA");
});

test("a pill with a short label keeps the full label for screen readers and on hover", () => {
  const root = render(<StateBadges states={["early access", "beta"]} />);
  const ea = root.querySelector<HTMLElement>('[data-state="early access"]');
  assert.equal(ea?.textContent, "EA");
  assert.equal(ea?.getAttribute("aria-label"), "Early Access");
  assert.equal(ea?.title, "Early Access");
  const beta = root.querySelector<HTMLElement>('[data-state="beta"]');
  assert.equal(beta?.hasAttribute("title"), false, "no tooltip when the label is already in full");
});
