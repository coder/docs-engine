import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StateBadgeLinks, stateBadgeHref } from "./state-badge-links.js";

// The markup is parsed by the jsdom that test/jsdom-setup.mjs installs, and
// asserted on through DOM queries rather than pattern-matched as text.
function render(element: ReactElement): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = renderToStaticMarkup(element);
  return template.content;
}

const pill = (root: ParentNode, state: string) =>
  root.querySelector<HTMLElement>(`.docs-state-pill[data-state="${state}"]`);

test("the title pills link each state to the page that explains it, inside the version", () => {
  const root = render(<StateBadgeLinks states={["premium", "beta"]} versionBase="/@2.36" />);
  const wrapper = root.firstElementChild;
  assert.equal(root.children.length, 1, "one wrapper element");
  assert.equal(wrapper?.tagName, "DIV");
  assert.equal(wrapper?.className, "docs-state-pills");
  assert.equal(wrapper?.getAttribute("data-state-pills"), "title");

  const pills = [...(wrapper?.children ?? [])];
  assert.deepEqual(
    pills.map((el) => [el.tagName, el.getAttribute("data-state"), el.textContent]),
    [
      ["A", "premium", "Premium"],
      ["A", "beta", "Beta"],
    ],
    "one link per state, in manifest order",
  );

  const premium = pill(root, "premium");
  assert.equal(premium?.getAttribute("href"), "/@2.36/admin/licensing");
  assert.equal(premium?.dataset.tone, "purple");
  assert.equal(premium?.dataset.variant, "title");
  const beta = pill(root, "beta");
  assert.equal(beta?.getAttribute("href"), "/@2.36/install/releases/feature-stages");
  assert.equal(beta?.dataset.tone, "sky");
  assert.equal(beta?.dataset.variant, "title");

  for (const link of root.querySelectorAll("a")) {
    assert.equal(link.hasAttribute("target"), false, "an in-site link opens in the same tab");
    assert.equal(link.hasAttribute("rel"), false);
  }
});

test("the mainline has no version prefix, whether given as an empty string or a bare slash", () => {
  for (const versionBase of [undefined, "", "/"]) {
    const root = render(<StateBadgeLinks states={["premium"]} versionBase={versionBase} />);
    assert.equal(
      pill(root, "premium")?.getAttribute("href"),
      "/admin/licensing",
      JSON.stringify(versionBase),
    );
  }
});

test("a state without a link target, or whose target the version lacks, is a span under the title", () => {
  const deprecated = pill(render(<StateBadgeLinks states={["deprecated"]} />), "deprecated");
  assert.equal(deprecated?.tagName, "SPAN");
  assert.equal(deprecated?.dataset.tone, "red");
  assert.equal(deprecated?.dataset.variant, "title");
  assert.equal(deprecated?.textContent, "Deprecated");
  assert.equal(deprecated?.hasAttribute("href"), false);

  const missing = render(<StateBadgeLinks states={["premium"]} hasRoute={() => false} />);
  assert.equal(pill(missing, "premium")?.tagName, "SPAN");
  assert.equal(missing.querySelector("a"), null);

  const present = render(
    <StateBadgeLinks
      states={["premium", "beta"]}
      hasRoute={(route) => route === "admin/licensing"}
    />,
  );
  assert.equal(pill(present, "premium")?.tagName, "A");
  assert.equal(pill(present, "premium")?.getAttribute("href"), "/admin/licensing");
  assert.equal(pill(present, "beta")?.tagName, "SPAN");
});

test("nothing renders for no states, and an unknown value is skipped", () => {
  assert.equal(renderToStaticMarkup(<StateBadgeLinks states={[]} />), "");
  assert.equal(renderToStaticMarkup(<StateBadgeLinks states={undefined} />), "");
  assert.equal(renderToStaticMarkup(<StateBadgeLinks states={["gold"]} />), "");
  const mixed = render(<StateBadgeLinks states={["gold", "beta"]} />);
  assert.deepEqual(
    [...mixed.querySelectorAll(".docs-state-pill")].map((el) => el.getAttribute("data-state")),
    ["beta"],
  );
});

test("stateBadgeHref joins the version prefix and the target route", () => {
  assert.equal(stateBadgeHref("licensing", "/@2.36"), "/@2.36/admin/licensing");
  assert.equal(stateBadgeHref("feature-stages", ""), "/install/releases/feature-stages");
  assert.equal(stateBadgeHref("feature-stages", "/"), "/install/releases/feature-stages");
});
