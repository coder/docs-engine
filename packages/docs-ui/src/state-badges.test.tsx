import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StateBadges } from "./state-badges.js";

// The markup is parsed by the jsdom that test/jsdom-setup.mjs installs, and
// asserted on through DOM queries rather than pattern-matched as text.
function render(element: ReactElement): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = renderToStaticMarkup(element);
  return template.content;
}

test("the sidebar pills are plain spans, one per state, never a link", () => {
  const root = render(<StateBadges states={["premium", "early access"]} />);
  assert.deepEqual(
    [...root.children].map((el) => ({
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
        text: "Early Access",
      },
    ],
  );
  assert.equal(root.querySelector("a"), null);
});

test("nothing renders for no states, and an unknown value is skipped", () => {
  assert.equal(renderToStaticMarkup(<StateBadges states={[]} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={undefined} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={["gold"]} />), "");
  const mixed = render(<StateBadges states={["gold", "beta"]} />);
  assert.deepEqual(
    [...mixed.children].map((el) => el.getAttribute("data-state")),
    ["beta"],
  );
});

test("the alias spelling renders the same pill as the manifest spelling", () => {
  const pill = render(<StateBadges states={["early_access"]} />).querySelector<HTMLElement>(
    '[data-state="early_access"]',
  );
  assert.equal(pill?.dataset.tone, "orange");
  assert.equal(pill?.textContent, "Early Access");
});

// The loader plugin puts this module in the apps' route handlers' server
// graph, which should hold no client-boundary module (Next's or fumadocs'
// `Link`).
test("the sidebar module imports no client-boundary module", () => {
  const source = readFileSync(new URL("./state-badges.tsx", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["@coder/docs-config", "react"]);
});
